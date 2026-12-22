/**
 * Zuordnung der BPMN-Elemente (docs/03-prozessmodell.bpmn) zu dem, was die Oberfläche als „Jetzt dran“ zeigt.
 * `lane` beantwortet „von wem?“ – Text und Symbol übersetzt die Oberfläche.
 */
export type ProcessLane = 'group' | 'organizer' | 'platform' | 'bookingStaff';
export type ProcessStepKey =
  'vote' | 'compareOffers' | 'booking' | 'payment' | 'resolveCase' | 'meetingPoint' | 'meet';

export const PLANNING_TASK_IDS = [
  'Task_1_ReisedatumAuswaehlen',
  'Task_2_ReisedauerAuswaehlen',
  'Task_3_ReisezielAuswaehlen',
  'Task_4_AktivitaetenUeberlegen',
] as const;

const STEPS: readonly (readonly [elementId: string, key: ProcessStepKey, lane: ProcessLane])[] = [
  ...PLANNING_TASK_IDS.map((id) => [id, 'vote', 'group'] as const),
  ['Task_5_AngeboteVergleichen', 'compareOffers', 'organizer'],
  ['Task_6_UnterkunftBuchen', 'booking', 'platform'],
  ['Task_7_ZugticketBuchen', 'booking', 'platform'],
  ['Task_10_FehlgeschlageneBuchungKlaeren', 'resolveCase', 'bookingStaff'],
  ['Sub_ZahlungAbwickeln', 'payment', 'platform'],
  ['Task_BuchungenBestaetigen', 'booking', 'platform'],
  ['Task_8_TreffpunktFestlegen', 'meetingPoint', 'organizer'],
  ['Task_9_AmBahnhofTreffen', 'meet', 'group'],
];

export interface CurrentStep {
  elementId: string;
  key: ProcessStepKey;
  lane: ProcessLane;
}

/** Der fachlich relevante aktive Schritt; Rand-Ereignisse (Timer, Nachrichten) zählen nicht. */
export function currentStep(activeSteps: readonly string[]): CurrentStep | null {
  for (const [elementId, key, lane] of STEPS) {
    if (activeSteps.includes(elementId)) return { elementId, key, lane };
  }
  return null;
}

/** Fachlicher Schritt eines BPMN-Elements; null für Gateways, Timer und Nachrichten */
export function stepKeyOf(elementId: string): ProcessStepKey | null {
  return STEPS.find(([id]) => id === elementId)?.[1] ?? null;
}
