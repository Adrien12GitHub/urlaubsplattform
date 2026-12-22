import { describe, expect, it } from 'vitest';
import { zonedDateTime } from './dates.ts';
import {
  departureInstant,
  meetingPointSchema,
  meetingTimeIssue,
  minutesBeforeDeparture,
  suggestMeetingTime,
} from './meeting-point.ts';

const departure = { date: '2026-12-04', time: '14:12' };
const now = new Date('2026-12-01T10:00:00Z');
const valid = { place: 'Augsburg Hbf, Haupteingang', time: '13:50', message: '', reminderMinutes: 60 };

const issues = (input: unknown) => {
  const result = meetingPointSchema(departure, now).safeParse(input);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join('.')}:${i.message}`);
};

describe('Treffzeit', () => {
  it.each([
    ['13:50', null],
    ['14:11', null],
    ['14:12', 'meetingTimeAfterDeparture'],
    ['15:00', 'meetingTimeAfterDeparture'],
    ['', 'meetingTimeInvalid'],
    ['24:00', 'meetingTimeInvalid'],
    ['9:30', 'meetingTimeInvalid'],
  ])('%s → %s', (time, expected) => {
    expect(meetingTimeIssue(time, departure, now)).toBe(expected);
  });

  it('darf am Abreisetag nicht schon vorbei sein', () => {
    expect(meetingTimeIssue('13:50', departure, new Date('2026-12-04T12:49:00Z'))).toBeNull();
    expect(meetingTimeIssue('13:50', departure, new Date('2026-12-04T12:50:00Z'))).toBe('meetingTimePast');
  });

  it.each([
    ['14:12', '13:50'],
    ['08:00', '07:40'],
    ['00:10', '00:00'],
  ])('Vorschlag für Abfahrt %s: %s', (time, expected) => {
    expect(suggestMeetingTime(time)).toBe(expected);
  });

  it('Minuten vor der Abfahrt', () => {
    expect(minutesBeforeDeparture('13:50', '14:12')).toBe(22);
  });
});

describe('Maske 3', () => {
  it('nimmt gültige Eingaben an, Nachricht und Erinnerung sind freiwillig', () => {
    expect(issues(valid)).toEqual([]);
    expect(issues({ place: 'Gleis 4', time: '13:50', reminderMinutes: null })).toEqual([]);
  });

  it('meldet Fehler am Feld', () => {
    expect(issues({ ...valid, place: ' ' })).toEqual(['place:meetingPlaceLength']);
    expect(issues({ ...valid, time: '14:30' })).toEqual(['time:meetingTimeAfterDeparture']);
    expect(issues({ ...valid, message: 'x'.repeat(501) })).toEqual(['message:meetingMessageTooLong']);
    expect(issues({ ...valid, reminderMinutes: 7 })).toEqual(['reminderMinutes:reminderInvalid']);
  });
});

describe('Ortszeit der Plattform', () => {
  it.each([
    ['2026-12-04', '14:12', '2026-12-04T13:12:00.000Z'], // Winterzeit
    ['2027-07-02', '14:12', '2027-07-02T12:12:00.000Z'], // Sommerzeit
    ['2027-03-28', '01:30', '2027-03-28T00:30:00.000Z'], // vor der Umstellung
    ['2027-03-28', '03:30', '2027-03-28T01:30:00.000Z'], // danach
    ['2027-10-31', '00:30', '2027-10-30T22:30:00.000Z'],
    ['2027-10-31', '04:00', '2027-10-31T03:00:00.000Z'],
  ])('%s %s = %s', (date, time, expected) => {
    expect(zonedDateTime(date, time).toISOString()).toBe(expected);
  });

  it('Abfahrt als Zeitpunkt', () => {
    expect(departureInstant(departure).toISOString()).toBe('2026-12-04T13:12:00.000Z');
  });
});
