import { Engine, type BpmnEngineExecutionState } from 'bpmn-engine';
import type { Db } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { HttpError } from '../http-error.ts';
import type { ProcessModel } from './process-model.ts';

/** Namen aus `implementation="${environment.services.<name>}"` der Service- und Sendeaufgaben im BPMN */
export const SERVICE_TASKS = [
  'reserveAccommodation',
  'reserveTrainTickets',
  'sendPaymentLinks',
  'confirmBookings',
  'sendMeetingPoint',
] as const;
export type ServiceTaskName = (typeof SERVICE_TASKS)[number];

/** Antworten für die Gateways. Die Domäne entscheidet, die Engine fragt nur. */
export interface ProcessDecisions {
  alleZufrieden: boolean;
  angebotGewaehlt: boolean;
}

/**
 * Auftrag an ein Fremdsystem, ausgelöst durch eine Service- oder Sendeaufgabe. Die Engine ruft nichts selbst auf:
 * Aufträge werden in derselben Transaktion wie der Prozesszustand gespeichert (Outbox) und später ausgeführt.
 */
export interface ProcessEffect {
  task: ServiceTaskName;
  elementId: string;
}

export type ProcessTrigger = { kind: 'task'; elementId: string } | { kind: 'message'; messageId: string };

export interface ProcessSnapshot {
  businessKey: string;
  /** Wartende Aufgaben und Ereignisse, sortiert */
  activeSteps: string[];
  completed: boolean;
  timerDueAt: Date | null;
  version: number;
  effects: ProcessEffect[];
}

export class ProcessNotFoundError extends HttpError {
  constructor() {
    super(404, 'Prozess nicht gefunden');
  }
}

export class ProcessConflictError extends HttpError {
  constructor() {
    super(409, 'Der Vorgang wurde zwischenzeitlich geändert. Bitte neu laden.');
  }
}

export class ProcessStepNotActiveError extends HttpError {
  constructor() {
    super(409, 'Dieser Schritt ist gerade nicht dran.');
  }
}

export type EffectHandler = (
  tx: Prisma.TransactionClient,
  businessKey: string,
  effects: ProcessEffect[],
) => Promise<void>;

export interface ProcessRunnerOptions {
  db: Db;
  model: ProcessModel;
  /** Speichert ausgelöste Aufträge (Outbox) in der Transaktion des Prozesszustands */
  onEffects?: EffectHandler;
}

const UNDECIDED: ProcessDecisions = { alleZufrieden: false, angebotGewaehlt: false };

interface Run {
  engine: Engine;
  /** Aktuell wartende Elemente: oberste Ebene laut Engine plus Warte-Ereignisse in laufenden Teilprozessen */
  waitingSteps: () => Set<string>;
  effects: ProcessEffect[];
  isCompleted: () => boolean;
}

interface Captured {
  engineState: Prisma.InputJsonValue;
  activeSteps: string[];
  completed: boolean;
  timerDueAt: Date | null;
}

/**
 * Führt das BPMN-Modell je Reise aus (`businessKey`). Zustandslos zwischen Anfragen: Jeder Aufruf stellt die Engine
 * aus Postgres wieder her, wendet genau ein Ereignis an und speichert mit optimistischer Sperre. Ein Neustart des
 * Servers verliert dadurch nichts.
 */
export class ProcessRunner {
  readonly #db: Db;
  readonly #model: ProcessModel;
  readonly #onEffects: EffectHandler | undefined;

  constructor(options: ProcessRunnerOptions) {
    this.#db = options.db;
    this.#model = options.model;
    this.#onEffects = options.onEffects;
  }

  async start(businessKey: string): Promise<ProcessSnapshot> {
    const run = this.#createRun(businessKey, UNDECIDED);
    try {
      await run.engine.execute();
      const captured = await this.#capture(run);
      await this.#db.$transaction(async (tx) => {
        const existing = await tx.processInstance.findUnique({
          where: { businessKey },
          select: { id: true },
        });
        if (existing) throw new ProcessConflictError();
        await tx.processInstance.create({ data: { businessKey, ...captured } });
        await this.#onEffects?.(tx, businessKey, run.effects);
      });
      return { businessKey, ...withoutState(captured), version: 0, effects: run.effects };
    } finally {
      await stopEngine(run.engine);
    }
  }

  /**
   * Schließt eine Aufgabe ab oder stellt eine Nachricht zu.
   * @param expectedVersion Version, die der Aufrufer gesehen hat; weicht sie ab, wird nichts geändert.
   */
  async trigger(
    businessKey: string,
    trigger: ProcessTrigger,
    options: { decisions?: ProcessDecisions; expectedVersion?: number } = {},
  ): Promise<ProcessSnapshot> {
    return this.#withInstance(businessKey, options, (run) => {
      if (!this.#isExpected(trigger, run.waitingSteps())) throw new ProcessStepNotActiveError();
      const id = trigger.kind === 'task' ? trigger.elementId : trigger.messageId;
      if (!run.engine.execution) throw new Error('Prozess-Engine nicht gestartet');
      run.engine.execution.signal({ id });
    });
  }

  /**
   * Setzt Instanzen fort, deren Timer fällig ist (z. B. 48-Std.-Frist). Die Engine feuert abgelaufene Timer beim
   * Fortsetzen sofort. Läuft periodisch und nach jedem Aufwachen des Servers.
   * @returns Schlüssel der fortgesetzten Instanzen
   */
  async resumeDueTimers(now = new Date()): Promise<string[]> {
    const due = await this.#db.processInstance.findMany({
      where: { completed: false, timerDueAt: { lte: now } },
      select: { businessKey: true },
    });
    const resumed: string[] = [];
    for (const { businessKey } of due) {
      try {
        await this.#withInstance(businessKey, {}, () => undefined);
        resumed.push(businessKey);
      } catch (error) {
        // Gleichzeitig geändert: Der nächste Lauf versucht es erneut.
        if (!(error instanceof ProcessConflictError)) throw error;
      }
    }
    return resumed;
  }

  async #withInstance(
    businessKey: string,
    options: { decisions?: ProcessDecisions; expectedVersion?: number },
    act: (run: Run) => void,
  ): Promise<ProcessSnapshot> {
    const instance = await this.#db.processInstance.findUnique({ where: { businessKey } });
    if (!instance) throw new ProcessNotFoundError();
    if (options.expectedVersion !== undefined && options.expectedVersion !== instance.version) {
      throw new ProcessConflictError();
    }

    const run = this.#createRun(businessKey, options.decisions ?? UNDECIDED);
    try {
      run.engine.recover(instance.engineState as BpmnEngineExecutionState);
      await run.engine.resume();
      act(run);
      const captured = await this.#capture(run);
      const version = instance.version + 1;
      await this.#db.$transaction(async (tx) => {
        const { count } = await tx.processInstance.updateMany({
          where: { id: instance.id, version: instance.version },
          data: { ...captured, version },
        });
        if (count === 0) throw new ProcessConflictError();
        await this.#onEffects?.(tx, businessKey, run.effects);
      });
      return { businessKey, ...withoutState(captured), version, effects: run.effects };
    } finally {
      await stopEngine(run.engine);
    }
  }

  #createRun(businessKey: string, decisions: ProcessDecisions): Run {
    const effects: ProcessEffect[] = [];
    const serviceTasks = Object.fromEntries(
      SERVICE_TASKS.map((task) => [
        task,
        (message: { content: { id: string } }, done: (error: Error | null) => void) => {
          effects.push({ task, elementId: message.content.id });
          done(null);
        },
      ]),
    );
    const engine = new Engine({
      name: businessKey,
      moddleContext: this.#model.moddleContext,
      services: {
        ...serviceTasks,
        alleZufrieden: () => decisions.alleZufrieden,
        angebotGewaehlt: () => decisions.angebotGewaehlt,
      },
    });

    // Die Engine listet nur die oberste Ebene als wartend. Warte-Ereignisse innerhalb von Teilprozessen
    // (z. B. „Alle Anteile bezahlt“) verfolgen wir über Ereignisse samt Eltern-Element.
    const nestedWaits = new Map<string, string | undefined>();
    engine.broker.subscribeTmp(
      'event',
      'activity.*',
      (routingKey: string, message: { content: { id: string; parent?: { id: string } } }) => {
        const { id, parent } = message.content;
        if (routingKey === 'activity.wait' || routingKey === 'activity.timer')
          nestedWaits.set(id, parent?.id);
        if (routingKey === 'activity.leave') nestedWaits.delete(id);
      },
      { noAck: true },
    );
    const waitingSteps = () => {
      const steps = new Set((engine.execution?.getPostponed() ?? []).map((api) => api.id));
      for (const [id, parentId] of nestedWaits) if (parentId && steps.has(parentId)) steps.add(id);
      return steps;
    };
    let completed = false;
    engine.once('end', () => {
      completed = true;
    });
    return { engine, waitingSteps, effects, isCompleted: () => completed };
  }

  #isExpected(trigger: ProcessTrigger, waiting: Set<string>): boolean {
    if (trigger.kind === 'task') {
      return this.#model.taskIds.has(trigger.elementId) && waiting.has(trigger.elementId);
    }
    return [...waiting].some((id) => this.#model.messageByElement.get(id) === trigger.messageId);
  }

  async #capture(run: Run): Promise<Captured> {
    if (run.engine.state === 'error') throw new Error('Prozess-Engine im Fehlerzustand');
    const engineState = JSON.parse(JSON.stringify(await run.engine.getState())) as Prisma.InputJsonValue;
    // Die Typen von bpmn-elements kennen die laufenden Timer nicht; zur Laufzeit liegen sie unter `executing`.
    const timers = run.engine.environment.timers as unknown as { executing: { expireAt?: unknown }[] };
    const expiries = timers.executing
      .map((timer) => timer.expireAt)
      .filter((date): date is Date => date instanceof Date)
      .map((date) => date.getTime());
    return {
      engineState,
      activeSteps: [...run.waitingSteps()].sort(),
      completed: run.isCompleted(),
      timerDueAt: expiries.length > 0 ? new Date(Math.min(...expiries)) : null,
    };
  }
}

/** `stop()` kehrt bei einer bereits beendeten Engine nie zurück (bpmn-engine 26) – daher nur laufende stoppen. */
async function stopEngine(engine: Engine): Promise<void> {
  if (engine.state === 'running') await engine.stop();
}

function withoutState({ engineState: _engineState, ...rest }: Captured) {
  return rest;
}
