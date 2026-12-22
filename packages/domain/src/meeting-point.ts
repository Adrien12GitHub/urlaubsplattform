import { z } from 'zod';
import { zonedDateTime, type IsoDate } from './dates.ts';

/** Vorlauf der Erinnerung in Minuten; `null` = keine Erinnerung */
export const REMINDER_MINUTES = [30, 60, 120, 1_440] as const;
export type ReminderMinutes = (typeof REMINDER_MINUTES)[number];
export const DEFAULT_REMINDER: ReminderMinutes = 60;

export const MEETING_MESSAGE_MAX = 500;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Abfahrt des gebuchten Zuges: Abreisetag und Ortszeit („14:12“) */
export interface Departure {
  date: IsoDate;
  time: string;
}

export const departureInstant = (departure: Departure): Date => zonedDateTime(departure.date, departure.time);

/**
 * Warum die Treffzeit nicht geht – als Übersetzungsschlüssel; null = in Ordnung. Getroffen wird sich am Abreisetag
 * und vor der Abfahrt. Maske 3 und API nutzen dieselbe Regel.
 */
export function meetingTimeIssue(time: string, departure: Departure, now: Date): string | null {
  if (!TIME.test(time)) return 'meetingTimeInvalid';
  if (time >= departure.time) return 'meetingTimeAfterDeparture';
  if (zonedDateTime(departure.date, time).getTime() <= now.getTime()) return 'meetingTimePast';
  return null;
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export function minutesBeforeDeparture(time: string, departureTime: string): number {
  return minutesOf(departureTime) - minutesOf(time);
}

const SUGGESTED_LEAD_MINUTES = 20;

/** Vorschlag für die Treffzeit: 20 Minuten vor der Abfahrt, auf 5 Minuten abgerundet (14:12 → 13:50) */
export function suggestMeetingTime(departureTime: string): string {
  const minutes = Math.max(0, Math.floor((minutesOf(departureTime) - SUGGESTED_LEAD_MINUTES) / 5) * 5);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** Eingaben aus Maske 3 „Treffpunkt festlegen“ */
export function meetingPointSchema(departure: Departure, now: Date) {
  return z.object({
    place: z.string().trim().min(2, 'meetingPlaceLength').max(120, 'meetingPlaceLength'),
    time: z.string().superRefine((time, ctx) => {
      const issue = meetingTimeIssue(time, departure, now);
      if (issue) ctx.addIssue({ code: 'custom', message: issue });
    }),
    message: z.string().trim().max(MEETING_MESSAGE_MAX, 'meetingMessageTooLong').default(''),
    reminderMinutes: z
      .union(
        REMINDER_MINUTES.map((minutes) => z.literal(minutes)),
        'reminderInvalid',
      )
      .nullable(),
  });
}
export type MeetingPointInput = z.infer<ReturnType<typeof meetingPointSchema>>;

/** „Gelesen“ gilt für genau die Fassung, die jemand vor sich hat – nicht für eine inzwischen geänderte. */
export const confirmMeetingPointSchema = z.object({ revision: z.number().int().positive() });
