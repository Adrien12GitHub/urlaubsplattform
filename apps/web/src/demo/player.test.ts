import { describe, expect, it } from 'vitest';
import { TourPlayer, type Stage } from './player.ts';
import type { TourStep } from './steps.ts';

const step = (id: string, extra: Partial<TourStep> = {}): TourStep => ({
  id,
  chapter: 'plan',
  persona: 'lena',
  target: `#${id}`,
  ...extra,
});
const act = [{ kind: 'click', target: 'button' }] as const;
const STEPS = [step('a', { acts: act, until: '#done' }), step('b'), step('c', { acts: act })];

/** Bühne, die mitschreibt. `talk` steuert, wie lange ein Untertitel dauert. */
function fakeStage(options: { talk?: 'instant' | 'endless'; missing?: Set<string> } = {}) {
  const log: string[] = [];
  const stage: Stage = {
    enter: async (s) => void log.push(`enter ${s.id}`),
    waitFor: async (selector) => !options.missing?.has(selector),
    perform: async () => void log.push('act'),
    narrate: (s, signal) => {
      log.push(`say ${s.id}`);
      if (options.talk !== 'endless') return Promise.resolve();
      return new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
    },
    play: (sound) => void log.push(sound),
    sleep: () => Promise.resolve(),
  };
  return { stage, log };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('TourPlayer', () => {
  it('spielt alle Schritte von selbst bis zum Ende', async () => {
    const { stage, log } = fakeStage();
    const player = new TourPlayer(STEPS, stage);
    void player.run();
    await settle();
    expect(log).toEqual([
      ...['enter a', 'say a', 'act', 'click'],
      ...['enter b', 'say b'],
      ...['enter c', 'say c', 'act', 'click'],
    ]);
    expect(player.state).toMatchObject({ index: 2, finished: true, busy: false });
    player.stop();
  });

  it('„Weiter“ kürzt den Untertitel ab, führt die Aktion aber aus', async () => {
    const { stage, log } = fakeStage({ talk: 'endless' });
    const player = new TourPlayer(STEPS, stage);
    void player.run();
    await settle();
    expect(log).toEqual(['enter a', 'say a']);
    player.next();
    await settle();
    expect(log).toEqual(['enter a', 'say a', 'act', 'click', 'enter b', 'say b']);
    player.stop();
  });

  it('„Zurück“ zeigt den Schritt noch einmal, ohne die Aktion zu wiederholen', async () => {
    const { stage, log } = fakeStage({ talk: 'endless' });
    const player = new TourPlayer(STEPS, stage);
    void player.run();
    await settle();
    player.next();
    await settle();
    player.previous();
    await settle();
    expect(player.state.index).toBe(0);
    player.next();
    await settle();
    expect(player.state.index).toBe(1);
    expect(log.filter((entry) => entry === 'act')).toHaveLength(1);
    player.stop();
  });

  it('in der Pause geht es nur mit „Weiter“ voran, danach spricht sie weiter', async () => {
    const { stage, log } = fakeStage({ talk: 'endless' });
    const player = new TourPlayer(STEPS, stage);
    void player.run();
    await settle();
    player.togglePause();
    await settle();
    expect(player.state).toMatchObject({ index: 0, paused: true });
    player.next();
    await settle();
    expect(player.state).toMatchObject({ index: 1, paused: true });
    expect(log).not.toContain('say b');
    player.togglePause();
    await settle();
    expect(log.at(-1)).toBe('say b');
    player.stop();
  });

  it('bleibt bei einem Fehler stehen und versucht es auf Wunsch noch einmal', async () => {
    const missing = new Set(['#done']);
    const { stage, log } = fakeStage({ missing });
    const player = new TourPlayer(STEPS, stage);
    void player.run();
    await settle();
    expect(player.state).toMatchObject({ index: 0, stuck: true });
    expect(player.done).toEqual([]);
    missing.clear();
    player.retry();
    await settle();
    expect(player.state).toMatchObject({ finished: true, stuck: false });
    expect(log.filter((entry) => entry === 'enter a')).toHaveLength(2);
    player.stop();
  });

  it('„Zurück“ wartet nicht auf eine Ansicht, die nicht kommt', async () => {
    const { stage } = fakeStage({ talk: 'endless' });
    stage.waitFor = (selector, signal) =>
      selector !== '#b'
        ? Promise.resolve(true)
        : new Promise((resolve) => signal.addEventListener('abort', () => resolve(false), { once: true }));
    const player = new TourPlayer(STEPS, stage, { index: 1 });
    void player.run();
    await settle();
    expect(player.state).toMatchObject({ index: 1, busy: true });
    player.previous();
    await settle();
    expect(player.state).toMatchObject({ index: 0, busy: false, stuck: false });
    player.stop();
  });

  it('setzt nach einem Neuladen beim gemerkten Schritt fort', async () => {
    const { stage, log } = fakeStage();
    const player = new TourPlayer(STEPS, stage, { index: 2, done: ['c'], paused: true });
    void player.run();
    await settle();
    player.next();
    await settle();
    expect(log).toEqual(['enter c']);
    expect(player.state.finished).toBe(true);
    player.stop();
  });
});
