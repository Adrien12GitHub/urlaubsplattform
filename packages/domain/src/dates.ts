/** Kalenderdaten als `YYYY-MM-DD` (ISO). Fachlich gilt die Zeitzone der Plattform: Europe/Berlin. */
export type IsoDate = string;

export const PLATFORM_TIME_ZONE = 'Europe/Berlin';
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** Heutiges Datum in der Zeitzone der Plattform */
export function todayIso(now: Date): IsoDate {
  return new Intl.DateTimeFormat('en-CA', { timeZone: PLATFORM_TIME_ZONE }).format(now);
}

export function nightsBetween(start: IsoDate, end: IsoDate): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Zeitpunkt einer Ortszeit („14:12“) in der Zeitzone der Plattform – auch rund um die Zeitumstellung */
export function zonedDateTime(date: IsoDate, time: string): Date {
  const wallClock = Date.parse(`${date}T${time}:00Z`);
  // Der Versatz hängt vom Zeitpunkt ab, den wir suchen: Die zweite Runde korrigiert Fälle nahe der Umstellung.
  const guess = wallClock - utcOffsetMs(wallClock);
  return new Date(wallClock - utcOffsetMs(guess));
}

const WALL_CLOCK = new Intl.DateTimeFormat('en-CA', {
  timeZone: PLATFORM_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function utcOffsetMs(instant: number): number {
  const parts = Object.fromEntries(
    WALL_CLOCK.formatToParts(instant).map(({ type, value }) => [type, Number(value)]),
  );
  return (
    Date.UTC(
      parts['year']!,
      parts['month']! - 1,
      parts['day'],
      parts['hour'],
      parts['minute'],
      parts['second'],
    ) - instant
  );
}
