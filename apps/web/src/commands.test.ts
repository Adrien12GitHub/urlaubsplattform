import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api-error.ts';
import { sendOnce } from './commands.ts';

const NO_WAIT = [0, 0];

describe('Kommandos genau einmal senden', () => {
  it('Doppelklick: eine Übertragung, beide bekommen das Ergebnis', async () => {
    const transmit = vi.fn(async () => 'ok');
    const results = await Promise.all([sendOnce('a', transmit), sendOnce('a', transmit)]);
    expect(results).toEqual(['ok', 'ok']);
    expect(transmit).toHaveBeenCalledTimes(1);
  });

  it('danach ist dasselbe Kommando wieder möglich – mit neuem Schlüssel', async () => {
    const transmit = vi.fn(async (key: string) => key);
    const first = await sendOnce('b', transmit);
    const second = await sendOnce('b', transmit);
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(second).not.toBe(first);
  });

  it('Netzfehler: Wiederholung mit demselben Schlüssel', async () => {
    const keys: string[] = [];
    const transmit = async (key: string) => {
      keys.push(key);
      if (keys.length === 1) throw new TypeError('Failed to fetch');
      if (keys.length === 2) throw new ApiError(409, 'läuft noch', [], 'requestInProgress');
      return 'ok';
    };
    await expect(sendOnce('c', transmit, NO_WAIT)).resolves.toBe('ok');
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
  });

  it('fachliche Ablehnungen werden nicht wiederholt', async () => {
    const transmit = vi.fn(async () => {
      throw new ApiError(409, 'geht nicht');
    });
    await expect(sendOnce('d', transmit, NO_WAIT)).rejects.toThrow('geht nicht');
    expect(transmit).toHaveBeenCalledTimes(1);
  });
});
