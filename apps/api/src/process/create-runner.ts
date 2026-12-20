import type { Db } from '../db.ts';
import { storeEffectsInOutbox } from '../outbox/outbox.ts';
import type { ProcessModel } from './process-model.ts';
import { ProcessRunner } from './process-runner.ts';

/** ProcessRunner, dessen Service- und Sendeaufgaben als Outbox-Aufträge gespeichert werden. */
export function createProcessRunner(db: Db, model: ProcessModel): ProcessRunner {
  return new ProcessRunner({ db, model, onEffects: storeEffectsInOutbox });
}
