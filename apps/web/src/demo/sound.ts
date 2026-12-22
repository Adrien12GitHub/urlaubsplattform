import type { Language } from '@urlaub/domain';
import type { Sound } from './steps.ts';

const MS_PER_WORD = 380;
const MIN_READING_MS = 2_500;

/** Zeit zum Lesen eines Untertitels, wenn niemand spricht */
export function readingTime(text: string): number {
  return Math.max(MIN_READING_MS, text.trim().split(/\s+/).length * MS_PER_WORD);
}

export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish);
  });
}

/** Bevorzugt eine Stimme, die auf dem Gerät selbst läuft. */
export function pickVoice(
  voices: readonly SpeechSynthesisVoice[],
  language: Language,
): SpeechSynthesisVoice | null {
  const matching = voices.filter((voice) => voice.lang.toLowerCase().startsWith(language));
  return matching.find((voice) => voice.localService) ?? matching[0] ?? null;
}

/** Liest vor; ohne passende Stimme oder bei stummem Ton bleibt der Untertitel so lange stehen, wie man zum Lesen braucht. */
export async function speak(
  text: string,
  options: { language: Language; muted: boolean; signal: AbortSignal },
): Promise<void> {
  const { language, muted, signal } = options;
  const synthesis = globalThis.speechSynthesis as SpeechSynthesis | undefined;
  const voice = muted || !synthesis ? null : pickVoice(synthesis.getVoices(), language);
  if (!synthesis || !voice || signal.aborted) return sleep(readingTime(text), signal);

  const started = Date.now();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  const ended = new Promise<void>((resolve) => {
    utterance.onend = () => resolve();
    // z. B. vom Browser blockiert: dann wenigstens die Lesezeit abwarten
    utterance.onerror = () => resolve(sleep(readingTime(text) - (Date.now() - started), signal));
  });
  synthesis.speak(utterance);
  // Manche Browser melden das Ende nie – die Tour darf daran nicht hängen bleiben.
  await Promise.race([ended, sleep(readingTime(text) * 2 + 3_000, signal)]);
  synthesis.cancel();
}

let audio: AudioContext | undefined;

/** Beim Klick auf „Demo starten“ aufrufen: Browser erlauben Ton nur nach einer Bedienung. */
export function unlockSound(): void {
  if (typeof AudioContext === 'undefined') return;
  audio ??= new AudioContext();
  void audio.resume().catch(() => undefined);
  globalThis.speechSynthesis?.getVoices(); // lädt die Stimmenliste
}

const C5 = 523.25;
const E5 = 659.25;
const G5 = 783.99;
const C6 = 1046.5;

/** Tonfolgen: [Frequenz in Hz, Beginn in s, Dauer in s] */
const SOUNDS: Record<Sound, readonly [number, number, number][]> = {
  click: [[1300, 0, 0.05]],
  success: [
    [C5, 0, 0.5],
    [E5, 0.09, 0.5],
    [G5, 0.18, 0.8],
  ],
  deny: [
    [330, 0, 0.14],
    [262, 0.12, 0.25],
  ],
  fanfare: [
    [C5, 0, 0.5],
    [E5, 0.11, 0.5],
    [G5, 0.22, 0.5],
    [C6, 0.33, 1.3],
  ],
};
const VOLUME = 0.12;
const SILENCE = 0.0001;

/** Kurze Klänge, im Browser erzeugt – keine Audiodateien */
export function playSound(sound: Sound): void {
  if (audio?.state !== 'running') return;
  for (const [frequency, start, duration] of SOUNDS[sound]) {
    const at = audio.currentTime + 0.01 + start;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(SILENCE, at);
    gain.gain.exponentialRampToValueAtTime(VOLUME, at + 0.005);
    gain.gain.exponentialRampToValueAtTime(SILENCE, at + duration);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(at);
    oscillator.stop(at + duration + 0.02);
  }
}
