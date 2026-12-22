import { todayIso } from '@urlaub/domain';
import type { Db } from '../db.ts';
import {
  ProcessConflictError,
  ProcessStepNotActiveError,
  type ProcessRunner,
  type ProcessTrigger,
} from '../process/process-runner.ts';
import { applyMilestones } from '../trips/milestones.ts';
import { departsAt } from './departure-time.ts';

export const TASK_SET_MEETING_POINT = 'Task_8_TreffpunktFestlegen';
export const TASK_MEET = 'Task_9_AmBahnhofTreffen';

/**
 * Die Plattform schließt die manuelle Aufgabe 9 zur Abfahrt (A10) → „Alle sitzen im Zug“. Hat die Organisatorin den
 * Treffpunkt nie verschickt, endet auch Aufgabe 8: Nach der Abfahrt ist beides gegenstandslos (A45).
 * @returns false, wenn die Reise nicht (mehr) auf die Abfahrt wartet – ein zweiter Aufruf ändert nichts
 */
export async function closeDeparture(options: {
  db: Db;
  runner: ProcessRunner;
  tripId: string;
}): Promise<boolean> {
  const { db, runner, tripId } = options;
  const instance = await db.processInstance.findUnique({ where: { businessKey: tripId } });
  const meet: ProcessTrigger = { kind: 'task', elementId: TASK_MEET };
  let triggers: ProcessTrigger[];
  if (instance?.activeSteps.includes(TASK_MEET)) triggers = [meet];
  else if (instance?.activeSteps.includes(TASK_SET_MEETING_POINT))
    triggers = [{ kind: 'task', elementId: TASK_SET_MEETING_POINT }, meet];
  else return false;

  try {
    await runner.trigger(tripId, triggers, {
      expectedVersion: instance.version,
      inTransaction: (tx, snapshot) => applyMilestones(tx, tripId, 'BOOKED', snapshot.passed),
    });
    return true;
  } catch (error) {
    if (error instanceof ProcessConflictError || error instanceof ProcessStepNotActiveError) return false;
    throw error;
  }
}

/** Alle gebuchten Reisen, deren Zug abgefahren ist – auch solche, die während einer Serverpause fällig wurden. */
export async function closeDueDepartures(options: {
  db: Db;
  runner: ProcessRunner;
  now: Date;
}): Promise<string[]> {
  const { db, runner, now } = options;
  const candidates = await db.trip.findMany({
    where: { status: 'BOOKED', departureDate: { lte: new Date(`${todayIso(now)}T00:00:00Z`) } },
    select: {
      id: true,
      departureDate: true,
      offers: { where: { chosenAt: { not: null } }, select: { departureTime: true }, take: 1 },
    },
  });
  const closed: string[] = [];
  for (const trip of candidates) {
    const departure = departsAt(trip);
    if (!departure || departure > now) continue;
    if (await closeDeparture({ db, runner, tripId: trip.id })) closed.push(trip.id);
  }
  return closed;
}
