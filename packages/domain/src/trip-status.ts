import { defineStateMachine } from './state-machine.ts';

/** Reisestatus = Meilensteine im BPMN-Modell (docs/02-domaenenmodell.md). */
export const TRIP_STATUSES = ['PLANNING', 'PLAN_FIXED', 'BOOKED', 'ALL_ABOARD'] as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];

export const tripStatusMachine = defineStateMachine<TripStatus>('Reise', {
  PLANNING: ['PLAN_FIXED'],
  PLAN_FIXED: ['BOOKED'],
  BOOKED: ['ALL_ABOARD'],
  ALL_ABOARD: [],
});

/** BPMN-Element, das den Meilenstein erreicht (docs/03-prozessmodell.bpmn). */
export const TRIP_STATUS_MILESTONE: Readonly<Record<string, TripStatus>> = {
  Event_ReiseplanSteht: 'PLAN_FIXED',
  Event_ReiseGebucht: 'BOOKED',
  End_AlleSitzenImZug: 'ALL_ABOARD',
};
