import type { Act, Sound, TourStep } from './steps.ts';

/** Was der Player von der Seite braucht – im Test durch eine Attrappe ersetzt */
export interface Stage {
  /** Persona anmelden und die Ansicht des Schritts öffnen */
  enter(step: TourStep): Promise<void>;
  /** Wartet auf ein sichtbares Element; false nach Ablauf der Zeit oder bei Abbruch */
  waitFor(selector: string, signal: AbortSignal): Promise<boolean>;
  perform(act: Act, signal: AbortSignal): Promise<void>;
  /** Liest den Untertitel vor oder wartet die Lesezeit ab; endet bei Abbruch sofort */
  narrate(step: TourStep, signal: AbortSignal): Promise<void>;
  play(sound: Sound): void;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

export interface TourState {
  index: number;
  /** angehalten: Die Tour geht nur mit „Weiter“ voran */
  paused: boolean;
  /** Seite lädt oder eine Aktion läuft */
  busy: boolean;
  /** Der Schritt hat nicht geklappt; die Regie wartet auf „Nochmal“ oder „Weiter“ */
  stuck: boolean;
  finished: boolean;
}

/** Zeit, um das Ergebnis einer Aktion zu sehen */
const RESULT_MS = 1_800;

/**
 * Spielt das Drehbuch: Ansicht öffnen → Untertitel → Aktion → weiter. Jede Aktion läuft höchstens einmal: „Zurück“
 * zeigt frühere Ansichten im heutigen Stand, macht aber nichts rückgängig.
 */
export class TourPlayer {
  readonly #steps: readonly TourStep[];
  readonly #stage: Stage;
  readonly #done: Set<string>;
  readonly #listeners = new Set<() => void>();
  readonly #stop = new AbortController();
  #state: TourState;
  /** Unterbricht das Warten des laufenden Schritts (Pause, Weiter, Ton an/aus …) */
  #interrupt = new AbortController();
  /** Beendet das Warten auf eine Ansicht, die niemand mehr sehen will (Zurück, Nochmal, Beenden) */
  #leave = new AbortController();
  #skip = false;
  #jump: number | null = null;

  constructor(
    steps: readonly TourStep[],
    stage: Stage,
    from: { index?: number; done?: readonly string[]; paused?: boolean } = {},
  ) {
    this.#steps = steps;
    this.#stage = stage;
    this.#done = new Set(from.done);
    this.#state = {
      index: Math.min(Math.max(from.index ?? 0, 0), steps.length - 1),
      paused: from.paused ?? false,
      busy: true,
      stuck: false,
      finished: false,
    };
  }

  get state(): TourState {
    return this.#state;
  }

  get done(): string[] {
    return [...this.#done];
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getState = (): TourState => this.#state;

  /** Läuft bis `stop()` */
  async run(): Promise<void> {
    while (!this.#stopped) {
      await this.#playStep(this.#steps[this.#state.index]!);
      if (this.#stopped) return;
      if (this.#jump === null && this.#state.index === this.#steps.length - 1) {
        this.#set({ finished: true, busy: false });
        await this.#untilInterrupted(() => this.#jump !== null);
        if (this.#stopped) return;
      }
      const index = this.#jump ?? this.#state.index + 1;
      this.#jump = null;
      this.#set({ index, finished: false });
    }
  }

  next = (): void => {
    if (this.#state.finished) return;
    this.#skip = true;
    this.#wake();
  };

  previous = (): void => this.#jumpTo(Math.max(0, this.#state.index - 1));

  /** Den Schritt noch einmal versuchen */
  retry = (): void => this.#jumpTo(this.#state.index);

  togglePause = (): void => {
    if (this.#state.finished) return;
    this.#set({ paused: !this.#state.paused });
    this.#wake();
  };

  /** Ton an oder aus: den laufenden Untertitel neu beginnen */
  restartNarration = (): void => this.#wake();

  stop = (): void => {
    this.#stop.abort();
    this.#leave.abort();
    this.#wake();
  };

  get #stopped(): boolean {
    return this.#stop.signal.aborted;
  }

  get #leaving(): boolean {
    return this.#stopped || this.#jump !== null;
  }

  async #playStep(step: TourStep): Promise<void> {
    this.#skip = false;
    this.#leave = new AbortController();
    this.#set({ busy: true, stuck: false });
    const ready = await this.#attempt(async () => {
      await this.#stage.enter(step);
      return this.#leaving || (await this.#stage.waitFor(step.target, this.#leave.signal));
    });
    if (this.#leaving) return;
    if (!ready) return this.#beStuck();

    this.#set({ busy: false });
    await this.#whilePlaying((signal) => this.#stage.narrate(step, signal));
    if (this.#leaving) return;

    if (step.acts && !this.#done.has(step.id)) {
      this.#set({ busy: true });
      const worked = await this.#attempt(async () => {
        for (const act of step.acts!) await this.#stage.perform(act, this.#stop.signal);
        return !step.until || (await this.#stage.waitFor(step.until, this.#stop.signal));
      });
      if (this.#stopped) return;
      if (!worked) return this.#leaving ? undefined : this.#beStuck();
      this.#done.add(step.id);
      this.#stage.play(step.sound ?? 'click');
      this.#set({ busy: false });
    }
    await this.#whilePlaying((signal) => this.#stage.sleep(RESULT_MS, signal));
  }

  async #attempt(run: () => Promise<boolean>): Promise<boolean> {
    try {
      return await run();
    } catch {
      return false;
    }
  }

  async #beStuck(): Promise<void> {
    this.#skip = false;
    this.#set({ busy: false, stuck: true });
    await this.#untilInterrupted(() => this.#skip || this.#jump !== null);
  }

  /** Führt etwas Zeitliches aus; in der Pause ruht es und beginnt danach von vorn. Endet bei „Weiter“ sofort. */
  async #whilePlaying(run: (signal: AbortSignal) => Promise<void>): Promise<void> {
    while (!this.#skip && !this.#leaving) {
      const { signal } = this.#interrupt;
      if (this.#state.paused) await aborted(signal);
      else {
        await run(signal);
        if (!signal.aborted) return;
      }
    }
  }

  async #untilInterrupted(condition: () => boolean): Promise<void> {
    while (!condition() && !this.#stopped) await aborted(this.#interrupt.signal);
  }

  #jumpTo(index: number): void {
    this.#jump = index;
    this.#leave.abort();
    this.#wake();
  }

  #wake(): void {
    const current = this.#interrupt;
    this.#interrupt = new AbortController();
    current.abort();
  }

  #set(change: Partial<TourState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }
}

function aborted(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
}
