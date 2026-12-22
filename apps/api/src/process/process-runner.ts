import { Engine, type BpmnEngineExecutionState } from 'bpmn-engine';
import { stepKeyOf } from '@urlaub/domain';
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
  /** In diesem Aufruf abgeschlossene Elemente, in Reihenfolge – z. B. Meilenstein "Event_ReiseplanSteht" */
  passed: string[];
}

/** Fachliche Änderungen, die mit dem Prozesszustand gemeinsam gespeichert werden – oder gar nicht. */
export type InTransaction = (tx: Prisma.TransactionClient, snapshot: ProcessSnapshot) => Promise<void>;

export interface TriggerOptions {
  decisions?: ProcessDecisions;
  /** Version, die der Aufrufer gesehen hat; weicht sie ab, wird nichts geändert. */
  expectedVersion?: number;
  inTransaction?: InTransaction;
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
  passed: string[];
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

  async start(
    businessKey: string,
    options: { inTransaction?: InTransaction } = {},
  ): Promise<ProcessSnapshot> {
    const run = this.#createRun(businessKey, UNDECIDED);
    try {
      await run.engine.execute();
      const captured = await this.#capture(run);
      const snapshot = this.#snapshot(businessKey, captured, 0, run);
      await this.#db.$transaction(async (tx) => {
        const existing = await tx.processInstance.findUnique({
          where: { businessKey },
          select: { id: true },
        });
        if (existing) throw new ProcessConflictError();
        const instance = await tx.processInstance.create({ data: { businessKey, ...captured } });
        await logSteps(tx, instance.id, [], captured.activeSteps, []);
        await this.#onEffects?.(tx, businessKey, run.effects);
        await options.inTransaction?.(tx, snapshot);
      });
      return snapshot;
    } finally {
      await stopEngine(run.engine);
    }
  }

  /**
   * Schließt Aufgaben ab oder stellt Nachrichten zu – mehrere nacheinander in einem Durchgang und einer Transaktion
   * (z. B. Aufgaben 1–4 beim Schließen der Abstimmung). Jeder Schritt muss beim Anwenden dran sein.
   */
  async trigger(
    businessKey: string,
    triggers: ProcessTrigger | readonly ProcessTrigger[],
    options: TriggerOptions = {},
  ): Promise<ProcessSnapshot> {
    const list: readonly ProcessTrigger[] = Array.isArray(triggers) ? triggers : [triggers];
    return this.#withInstance(businessKey, options, (run) => {
      for (const trigger of list) {
        if (!this.#isExpected(trigger, run.waitingSteps())) throw new ProcessStepNotActiveError();
        const id = trigger.kind === 'task' ? trigger.elementId : trigger.messageId;
        if (!run.engine.execution) throw new Error('Prozess-Engine nicht gestartet');
        run.engine.execution.signal({ id });
      }
    });
  }

  /**
   * Setzt Instanzen fort, deren Timer fällig ist (z. B. 48-Std.-Frist). Die Engine feuert abgelaufene Timer beim
   * Fortsetzen sofort. Läuft periodisch und nach jedem Aufwachen des Servers.
   * @returns Schlüssel der fortgesetzten Instanzen
   */
  async resumeDueTimers(now = new Date(), inTransaction?: InTransaction): Promise<string[]> {
    const due = await this.#db.processInstance.findMany({
      where: { completed: false, timerDueAt: { lte: now } },
      select: { businessKey: true },
    });
    const resumed: string[] = [];
    for (const { businessKey } of due) {
      try {
        // Beim Timer zählt gerade das, was beim Fortsetzen passiert (Grenzereignis gefeuert).
        await this.#withInstance(
          businessKey,
          { ...(inTransaction && { inTransaction }), keepResumed: true },
          () => undefined,
        );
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
    options: TriggerOptions & { keepResumed?: boolean },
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
      if (!options.keepResumed) run.passed.length = 0; // nur, was dieser Aufruf bewirkt
      act(run);
      const captured = await this.#capture(run);
      const version = instance.version + 1;
      const snapshot = this.#snapshot(businessKey, captured, version, run);
      await this.#db.$transaction(async (tx) => {
        const { count } = await tx.processInstance.updateMany({
          where: { id: instance.id, version: instance.version },
          data: { ...captured, version },
        });
        if (count === 0) throw new ProcessConflictError();
        await logSteps(tx, instance.id, instance.activeSteps, captured.activeSteps, run.passed);
        await this.#onEffects?.(tx, businessKey, run.effects);
        await options.inTransaction?.(tx, snapshot);
      });
      return snapshot;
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
    const passed: string[] = [];
    engine.broker.subscribeTmp(
      'event',
      'activity.*',
      (routingKey: string, message: { content: { id: string; parent?: { id: string } } }) => {
        const { id, parent } = message.content;
        if (routingKey === 'activity.wait' || routingKey === 'activity.timer')
          nestedWaits.set(id, parent?.id);
        if (routingKey === 'activity.leave') nestedWaits.delete(id);
        if (routingKey === 'activity.end') passed.push(id);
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
    return { engine, waitingSteps, effects, passed, isCompleted: () => completed };
  }

  #snapshot(businessKey: string, captured: Captured, version: number, run: Run): ProcessSnapshot {
    return {
      businessKey,
      activeSteps: captured.activeSteps,
      completed: captured.completed,
      timerDueAt: captured.timerDueAt,
      version,
      effects: run.effects,
      passed: [...run.passed],
    };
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

/**
 * Schreibt den Schrittverlauf fort: verlassene Schritte schließen, neu betretene eröffnen. Wird ein Schritt in einem
 * Durchgang beendet und erneut betreten (Aufgabe 5 nach „Budget erhöhen“), sind das zwei Aufenthalte.
 */
async function logSteps(
  tx: Prisma.TransactionClient,
  instanceId: string,
  before: readonly string[],
  after: readonly string[],
  passed: readonly string[],
): Promise<void> {
  const stays = (id: string) => before.includes(id) && after.includes(id) && !passed.includes(id);
  const isStep = (id: string) => stepKeyOf(id) !== null && !stays(id);
  const now = new Date();
  const left = before.filter(isStep);
  const entered = after.filter(isStep);
  if (left.length > 0) {
    await tx.processStepLog.updateMany({
      where: { instanceId, elementId: { in: left }, leftAt: null },
      data: { leftAt: now },
    });
  }
  if (entered.length > 0) {
    await tx.processStepLog.createMany({
      data: entered.map((elementId) => ({ instanceId, elementId, enteredAt: now })),
    });
  }
}

/** `stop()` kehrt bei einer bereits beendeten Engine nie zurück (bpmn-engine 26) – daher nur laufende stoppen. */
async function stopEngine(engine: Engine): Promise<void> {
  if (engine.state === 'running') await engine.stop();
}
