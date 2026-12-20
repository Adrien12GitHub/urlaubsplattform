import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Db } from '../src/db.ts';
import { loadProcessModel, type ProcessModel } from '../src/process/process-model.ts';
import {
  ProcessConflictError,
  ProcessNotFoundError,
  ProcessRunner,
  ProcessStepNotActiveError,
  type ProcessEffect,
} from '../src/process/process-runner.ts';
import { testDb } from './helpers.ts';

const PLANNING_TASKS = [
  'Task_1_ReisedatumAuswaehlen',
  'Task_2_ReisedauerAuswaehlen',
  'Task_3_ReisezielAuswaehlen',
  'Task_4_AktivitaetenUeberlegen',
] as const;
const AGREED = { alleZufrieden: true, angebotGewaehlt: true };
const HOURS_48 = 48 * 60 * 60 * 1000;

let db: Db;
let model: ProcessModel;
const keys: string[] = [];

/** Jeder Aufruf baut einen neuen Runner mit neu geladenem Modell – wie nach einem Server-Neustart. */
async function freshRunner(effects: ProcessEffect[] = []): Promise<ProcessRunner> {
  return new ProcessRunner({
    db,
    model: await loadProcessModel(),
    onEffects: async (_tx, _key, produced) => {
      effects.push(...produced);
    },
  });
}

function newKey(): string {
  const key = `test-${randomUUID()}`;
  keys.push(key);
  return key;
}

async function task(runner: ProcessRunner, key: string, elementId: string) {
  return runner.trigger(key, { kind: 'task', elementId }, { decisions: AGREED });
}

/** Startet eine Reise und führt sie bis „Zahlung abwickeln“. */
async function untilPayment(runner: ProcessRunner, key: string) {
  await runner.start(key);
  for (const id of PLANNING_TASKS) await task(runner, key, id);
  return task(runner, key, 'Task_5_AngeboteVergleichen');
}

beforeAll(async () => {
  db = testDb();
  model = await loadProcessModel();
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await db.processInstance.deleteMany({ where: { businessKey: { in: keys } } });
  await db.$disconnect();
});

describe('Prozessmodell', () => {
  it('lädt das dokumentierte BPMN ohne Warnungen und kennt Aufgaben und Nachrichten', () => {
    expect(model.taskIds).toContain('Task_10_FehlgeschlageneBuchungKlaeren');
    expect(model.taskIds).not.toContain('Task_6_UnterkunftBuchen');
    expect(model.messageByElement.get('Boundary_FallEroeffnet')).toBe('Message_FallEroeffnet');
    expect(model.messageByElement.get('Z_Event_AlleBezahlt')).toBe('Message_AlleAnteileBezahlt');
  });
});

describe('ProcessRunner', () => {
  it('Happy Path: von „Wir fahren weg“ bis „Alle sitzen im Zug“, jeder Schritt aus Postgres wiederhergestellt', async () => {
    const effects: ProcessEffect[] = [];
    const key = newKey();
    await (await freshRunner(effects)).start(key);

    for (const id of PLANNING_TASKS) await task(await freshRunner(effects), key, id);
    let snap = await task(await freshRunner(effects), key, 'Task_5_AngeboteVergleichen');

    expect(effects.map((e) => e.task)).toEqual([
      'reserveAccommodation',
      'reserveTrainTickets',
      'sendPaymentLinks',
    ]);
    expect(snap.activeSteps).toEqual([
      'Boundary_FallEroeffnet',
      'Boundary_Frist',
      'Sub_ZahlungAbwickeln',
      'Z_Event_AlleBezahlt',
    ]);
    expect(snap.timerDueAt!.getTime() - Date.now()).toBeGreaterThan(HOURS_48 - 60_000);

    snap = await (
      await freshRunner(effects)
    ).trigger(key, { kind: 'message', messageId: 'Message_AlleAnteileBezahlt' });
    expect(snap.activeSteps).toEqual(['Task_8_TreffpunktFestlegen']);
    expect(snap.timerDueAt).toBeNull();
    expect(effects.at(-1)).toEqual({ task: 'confirmBookings', elementId: 'Task_BuchungenBestaetigen' });

    snap = await task(await freshRunner(effects), key, 'Task_8_TreffpunktFestlegen');
    expect(snap.activeSteps).toEqual(['Task_9_AmBahnhofTreffen']);
    expect(effects.at(-1)?.task).toBe('sendMeetingPoint');

    snap = await task(await freshRunner(effects), key, 'Task_9_AmBahnhofTreffen');
    expect(snap).toMatchObject({ activeSteps: [], completed: true, timerDueAt: null });

    const row = await db.processInstance.findUniqueOrThrow({ where: { businessKey: key } });
    expect(row).toMatchObject({ completed: true, activeSteps: [], version: snap.version });
  });

  it('Gateway „Sind alle zufrieden?“: ohne Zustimmung beginnt die Abstimmung neu', async () => {
    const runner = await freshRunner();
    const key = newKey();
    await runner.start(key);
    for (const id of PLANNING_TASKS.slice(0, 3)) await task(runner, key, id);

    const snap = await runner.trigger(
      key,
      { kind: 'task', elementId: 'Task_4_AktivitaetenUeberlegen' },
      { decisions: { alleZufrieden: false, angebotGewaehlt: false } },
    );
    expect(snap.activeSteps).toEqual(['Task_1_ReisedatumAuswaehlen']);
  });

  it('Ausnahme Supportfall: bricht die Zahlung ab, Aufgabe 10, danach Buchungen bestätigen', async () => {
    const effects: ProcessEffect[] = [];
    const key = newKey();
    await untilPayment(await freshRunner(effects), key);

    let snap = await (
      await freshRunner(effects)
    ).trigger(key, { kind: 'message', messageId: 'Message_FallEroeffnet' });
    expect(snap.activeSteps).toEqual(['Task_10_FehlgeschlageneBuchungKlaeren']);
    expect(snap.timerDueAt).toBeNull();

    snap = await task(await freshRunner(effects), key, 'Task_10_FehlgeschlageneBuchungKlaeren');
    expect(snap.activeSteps).toEqual(['Task_8_TreffpunktFestlegen']);
    expect(effects.at(-1)?.task).toBe('confirmBookings');
  });

  it('Ausnahme Frist: nach 48 Std. setzt der Timer-Job die Reise fort, auch nach Neustart', async () => {
    const key = newKey();
    await untilPayment(await freshRunner(), key);

    const runner = await freshRunner();
    expect(await runner.resumeDueTimers()).not.toContain(key);

    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + HOURS_48 + 60_000 });
    expect(await runner.resumeDueTimers()).toContain(key);

    const row = await db.processInstance.findUniqueOrThrow({ where: { businessKey: key } });
    expect(row.activeSteps).toEqual(['Task_10_FehlgeschlageneBuchungKlaeren']);
    expect(row.timerDueAt).toBeNull();
  });

  it('lehnt Schritte ab, die nicht dran sind, und ändert dann nichts', async () => {
    const runner = await freshRunner();
    const key = newKey();
    const started = await runner.start(key);

    await expect(task(runner, key, 'Task_8_TreffpunktFestlegen')).rejects.toBeInstanceOf(
      ProcessStepNotActiveError,
    );
    await expect(
      runner.trigger(key, { kind: 'message', messageId: 'Message_AlleAnteileBezahlt' }),
    ).rejects.toBeInstanceOf(ProcessStepNotActiveError);
    // Service-Aufgaben kann niemand von außen abschließen
    await expect(task(runner, key, 'Task_6_UnterkunftBuchen')).rejects.toBeInstanceOf(
      ProcessStepNotActiveError,
    );

    const row = await db.processInstance.findUniqueOrThrow({ where: { businessKey: key } });
    expect(row.version).toBe(started.version);
  });

  it('optimistische Sperre: veraltete Version wird abgelehnt', async () => {
    const runner = await freshRunner();
    const key = newKey();
    await runner.start(key);
    await task(runner, key, 'Task_1_ReisedatumAuswaehlen');

    await expect(
      runner.trigger(key, { kind: 'task', elementId: 'Task_2_ReisedauerAuswaehlen' }, { expectedVersion: 0 }),
    ).rejects.toBeInstanceOf(ProcessConflictError);
  });

  it('gleichzeitige Anfragen: höchstens eine gewinnt', async () => {
    const key = newKey();
    await (await freshRunner()).start(key);
    const [a, b] = [await freshRunner(), await freshRunner()];

    const results = await Promise.allSettled([
      task(a, key, 'Task_1_ReisedatumAuswaehlen'),
      task(b, key, 'Task_1_ReisedatumAuswaehlen'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const row = await db.processInstance.findUniqueOrThrow({ where: { businessKey: key } });
    expect(row.version).toBe(1);
  });

  it('mehrere Schritte in einem Durchgang melden den erreichten Meilenstein', async () => {
    const runner = await freshRunner();
    const key = newKey();
    await runner.start(key);

    const snap = await runner.trigger(
      key,
      PLANNING_TASKS.map((elementId) => ({ kind: 'task' as const, elementId })),
      { decisions: AGREED },
    );
    expect(snap.activeSteps).toEqual(['Task_5_AngeboteVergleichen']);
    expect(snap.passed).toContain('Event_ReiseplanSteht');
    expect(snap.version).toBe(1);
  });

  it('scheitert die fachliche Änderung, bleibt auch der Prozesszustand unverändert', async () => {
    const runner = await freshRunner();
    const key = newKey();
    await runner.start(key);

    await expect(
      runner.trigger(
        key,
        { kind: 'task', elementId: 'Task_1_ReisedatumAuswaehlen' },
        {
          inTransaction: async () => {
            throw new Error('Fachregel verletzt');
          },
        },
      ),
    ).rejects.toThrow('Fachregel verletzt');
    const row = await db.processInstance.findUniqueOrThrow({ where: { businessKey: key } });
    expect(row).toMatchObject({ version: 0, activeSteps: ['Task_1_ReisedatumAuswaehlen'] });
  });

  it('startet je Reise nur einen Prozess und meldet unbekannte Reisen', async () => {
    const runner = await freshRunner();
    const key = newKey();
    await runner.start(key);

    await expect(runner.start(key)).rejects.toBeInstanceOf(ProcessConflictError);
    await expect(task(runner, 'gibt-es-nicht', 'Task_1_ReisedatumAuswaehlen')).rejects.toBeInstanceOf(
      ProcessNotFoundError,
    );
  });
});
