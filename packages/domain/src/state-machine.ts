/**
 * Kleiner, typsicherer Statusautomat. Jede Entität mit Status (Reise, Buchung, Zahlung, Fall, Freigabe)
 * beschreibt ihre erlaubten Übergänge damit – Statuswechsel laufen nur über `transition`.
 */
export type TransitionTable<S extends string> = Readonly<Record<S, readonly S[]>>;

export class InvalidTransitionError extends Error {
  readonly from: string;
  readonly to: string;

  constructor(entity: string, from: string, to: string) {
    super(`${entity}: Übergang ${from} → ${to} ist nicht erlaubt`);
    this.name = 'InvalidTransitionError';
    this.from = from;
    this.to = to;
  }
}

export interface StateMachine<S extends string> {
  readonly entity: string;
  readonly states: readonly S[];
  canTransition(from: S, to: S): boolean;
  /** Liefert den neuen Status oder wirft `InvalidTransitionError`. */
  transition(from: S, to: S): S;
  allowedTargets(from: S): readonly S[];
}

export function defineStateMachine<S extends string>(
  entity: string,
  table: TransitionTable<S>,
): StateMachine<S> {
  const states = Object.keys(table) as S[];
  return {
    entity,
    states,
    canTransition: (from, to) => table[from].includes(to),
    transition(from, to) {
      if (!table[from].includes(to)) throw new InvalidTransitionError(entity, from, to);
      return to;
    },
    allowedTargets: (from) => table[from],
  };
}
