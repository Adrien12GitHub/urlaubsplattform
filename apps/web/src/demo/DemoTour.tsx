import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { Language } from '@urlaub/domain';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../api.ts';
import i18n, { setLanguage } from '../i18n.ts';
import { DemoContext, type DemoControl } from './context.ts';
import { fillField, reveal, waitForElement, waitUntilEnabled } from './page-control.ts';
import { TourPlayer, type Stage } from './player.ts';
import { playSound, sleep, speak, unlockSound } from './sound.ts';
import { fillPlaceholders, PERSONA_NAMES, TOUR_STEPS, type Act, type TourStep } from './steps.ts';

const STORAGE_KEY = 'urlaub.demo-tour';
const GROUP_PAYMENTS_RETRY_MS = 1_000;
const NEVER = new AbortController().signal;

/** Stand der Tour – übersteht ein Neuladen der Seite */
interface SavedTour {
  tripId: string;
  language: Language;
  muted: boolean;
  index: number;
  done: string[];
  /** Adressen, die sich erst unterwegs ergeben (Zahlseite, Fall), je Schritt */
  paths: Record<string, string>;
}

interface RunningTour {
  saved: SavedTour;
  player: TourPlayer;
}

/** Stellt den Demo-Modus bereit und zeigt während der Tour die Regie-Leiste. */
export function DemoProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const demo = useQuery({ queryKey: ['demo'], queryFn: api.demo, staleTime: Infinity });
  const [tour, setTour] = useState<RunningTour | null>(null);
  const current = useRef<TourPlayer | null>(null);
  // `navigate` ist nach jedem Seitenwechsel eine neue Funktion – die laufende Tour darf davon nicht neu beginnen.
  const latestNavigate = useRef(navigate);
  useEffect(() => {
    latestNavigate.current = navigate;
  }, [navigate]);

  const run = useCallback(
    (saved: SavedTour, paused: boolean): TourPlayer => {
      const stage = createStage(saved, queryClient, (path) => void latestNavigate.current(path));
      const player = new TourPlayer(TOUR_STEPS, stage, { index: saved.index, done: saved.done, paused });
      const persist = () => {
        saved.index = player.state.index;
        saved.done = player.done;
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
      };
      persist();
      player.subscribe(persist);
      current.current?.stop(); // es läuft immer nur eine Tour
      current.current = player;
      setTour({ saved, player });
      void player.run();
      return player;
    },
    [queryClient],
  );

  // Nach dem Neuladen geht es beim selben Schritt weiter – angehalten, denn Ton braucht erst wieder einen Klick.
  const enabled = demo.data?.enabled === true;
  useEffect(() => {
    const saved = enabled ? readSaved() : null;
    if (!saved) return;
    const player = run(saved, true);
    return () => player.stop();
  }, [enabled, run]);

  const start = useCallback(async () => {
    unlockSound();
    const { tripId } = await api.startTour();
    run({ tripId, language: i18n.language as Language, muted: false, index: 0, done: [], paths: {} }, false);
  }, [run]);

  const end = useCallback(
    (options: { signOut: boolean }) => {
      if (!tour) return;
      tour.player.stop();
      sessionStorage.removeItem(STORAGE_KEY);
      setTour(null);
      if (!options.signOut) return;
      void api.logout().then(() => {
        forgetPerson(queryClient);
        queryClient.setQueryData(['me'], null);
        setLanguage(tour.saved.language);
      });
    },
    [tour, queryClient],
  );

  const control = useMemo<DemoControl>(
    () => ({ enabled, touring: tour !== null, start }),
    [enabled, tour, start],
  );
  return (
    <DemoContext value={control}>
      {children}
      {tour && <TourPanel key={tour.saved.tripId} tour={tour} onEnd={end} onRestart={start} />}
    </DemoContext>
  );
}

function readSaved(): SavedTour | null {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as SavedTour | null;
  } catch {
    return null;
  }
}

/** Daten der vorigen Person verwerfen; die Abfrage 'me' bleibt bestehen, an ihr hängt die App. */
function forgetPerson(queryClient: QueryClient): void {
  queryClient.removeQueries({ predicate: (query) => !['me', 'demo'].includes(String(query.queryKey[0])) });
}

function createStage(saved: SavedTour, queryClient: QueryClient, navigate: (path: string) => void): Stage {
  const resolve = (text: string) => fillPlaceholders(text, { trip: saved.tripId, ...saved.paths });
  const here = () => window.location.pathname + window.location.search;

  const element = async (selector: string, signal: AbortSignal): Promise<HTMLElement> => {
    const found = await waitForElement(resolve(selector), signal);
    if (!found) throw new Error(`Demo: ${selector} nicht gefunden`);
    return found;
  };

  const perform = async (act: Act, signal: AbortSignal): Promise<void> => {
    if (act.kind === 'groupPayments') {
      while (!signal.aborted && (await api.payGroupShares(saved.tripId)).open > 0) {
        await sleep(GROUP_PAYMENTS_RETRY_MS, signal);
      }
      return;
    }
    const target = await element(act.target, signal);
    await waitUntilEnabled(target, signal);
    if (act.kind === 'fill') fillField(target, act.value);
    else if (act.kind === 'open') (target as HTMLDetailsElement).open = true;
    else if (act.kind === 'check') {
      if (!(target as HTMLInputElement).checked) target.click();
    } else if (target instanceof HTMLAnchorElement && target.origin === window.location.origin) {
      // Innerhalb der App wechseln: Ein Neuladen (Link zur Zahlseite) würde Stimme und Klänge sperren.
      navigate(target.pathname + target.search);
    } else target.click();
  };

  return {
    async enter(step) {
      // Nach dem Neuladen erst abwarten, wer angemeldet ist – sonst bräche der Wechsel die Abfragen der Seite ab.
      while (queryClient.getQueryState(['me'])?.status === 'pending') await sleep(50, NEVER);
      const me = queryClient.getQueryData<{ login: string } | null>(['me']);
      if (me?.login !== step.persona) {
        await api.login(step.persona);
        await queryClient.cancelQueries();
        const user = await api.me();
        forgetPerson(queryClient);
        queryClient.setQueryData(['me'], user);
        // Erst wenn die App die neue Person zeigt, gelten deren Adressen.
        if (!(await waitForElement(`[data-user="${step.persona}"]`, NEVER))) {
          throw new Error('Demo: Anmeldung fehlgeschlagen');
        }
      }
      const path = step.path ? resolve(step.path) : saved.paths[step.id];
      if (path && path !== here()) navigate(path);
      saved.paths[step.id] = path ?? here();
    },
    async waitFor(selector, signal) {
      const found = await waitForElement(resolve(selector), signal);
      if (!found) return false;
      reveal(found);
      const caseId = /^\/cases\/([\w-]+)$/.exec(window.location.pathname)?.[1];
      if (caseId) saved.paths['case'] = caseId;
      return true;
    },
    perform,
    narrate: (step, signal) =>
      speak(caption(step, saved.language), { language: saved.language, muted: saved.muted, signal }),
    play(sound) {
      if (!saved.muted) playSound(sound);
    },
    sleep,
  };
}

const caption = (step: TourStep, language: Language): string =>
  i18n.getFixedT(language)(`demo.steps.${step.id}` as 'demo.start');

/** Regie-Leiste: Untertitel und Steuerung. Sie bleibt in der Sprache, in der die Tour gestartet wurde. */
function TourPanel(props: {
  tour: RunningTour;
  onEnd: (options: { signOut: boolean }) => void;
  onRestart: () => Promise<void>;
}) {
  const { tour, onEnd, onRestart } = props;
  const { player, saved } = tour;
  const { language } = saved;
  const { t } = useTranslation(undefined, { lng: language });
  const state = useSyncExternalStore(player.subscribe, player.getState);
  const [muted, setMuted] = useState(saved.muted);
  const panel = useRef<HTMLElement>(null);
  const step = TOUR_STEPS[state.index]!;

  const toggleMute = useCallback(() => {
    saved.muted = !saved.muted;
    setMuted(saved.muted);
    player.restartNarration();
  }, [player, saved]);

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    document.documentElement.classList.add('touring');
    return () => document.documentElement.classList.remove('touring');
  }, []);

  useEffect(() => {
    const keys: Record<string, () => void> = {
      ArrowRight: player.next,
      ArrowLeft: player.previous,
      ' ': player.togglePause,
      m: toggleMute,
      f: toggleFullscreen,
      Escape: () => onEnd({ signOut: false }),
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const action = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
      if (!action || (event.key !== 'Escape' && usesKeysItself(event))) return;
      event.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [player, onEnd, toggleMute]);

  const highlight = fillPlaceholders(step.target, { trip: saved.tripId });
  return (
    <>
      {/* Als Regel statt als Klasse am Element: So übersteht die Hervorhebung jedes Neuzeichnen der Seite. */}
      {!state.finished && (
        <style>{`${highlight} { outline: 4px solid #c2185b; outline-offset: 4px; }`}</style>
      )}
      <section
        ref={panel}
        tabIndex={-1}
        className="tour-panel"
        lang={language}
        aria-label={t('demo.panel')}
        data-keep-focus
        data-tour-step={state.index + 1}
      >
        <p className="tour-progress">
          {state.finished
            ? t('demo.finishedTitle')
            : `${t(`demo.chapters.${step.chapter}`)} · ${t('demo.progress', {
                current: state.index + 1,
                total: TOUR_STEPS.length,
              })}`}
        </p>
        <div aria-live="polite">
          {!state.finished && (
            <p className="tour-persona">
              {t('demo.seenBy', { name: PERSONA_NAMES[step.persona], role: t(`demo.roles.${step.persona}`) })}
            </p>
          )}
          <p className="tour-caption">{state.finished ? t('demo.finished') : caption(step, language)}</p>
          {state.stuck && (
            <p className="tour-problem">
              <span aria-hidden="true">⚠ </span>
              {t('demo.stuck')}
            </p>
          )}
        </div>
        {state.finished ? (
          <div className="tour-controls">
            <button type="button" className="tour-main" onClick={() => onEnd({ signOut: true })}>
              {t('demo.tryYourself')}
            </button>
            <button type="button" onClick={() => void onRestart()}>
              {t('demo.again')}
            </button>
          </div>
        ) : (
          <div className="tour-controls">
            <button type="button" onClick={player.previous} disabled={state.index === 0}>
              <span aria-hidden="true">← </span>
              {t('demo.previous')}
            </button>
            <button type="button" onClick={player.togglePause}>
              {t(state.paused ? 'demo.play' : 'demo.pause')}
            </button>
            {state.stuck && (
              <button type="button" onClick={player.retry}>
                {t('demo.retry')}
              </button>
            )}
            <button type="button" className="tour-main" onClick={player.next}>
              {t('demo.next')}
              <span aria-hidden="true"> →</span>
            </button>
            <button type="button" onClick={toggleMute}>
              {t(muted ? 'demo.unmute' : 'demo.mute')}
            </button>
            {document.fullscreenEnabled && (
              <button type="button" className="tour-wide-only" onClick={toggleFullscreen}>
                {t('demo.fullscreen')}
              </button>
            )}
            <button type="button" onClick={() => onEnd({ signOut: false })}>
              {t('demo.end')}
            </button>
            <span className="tour-busy" role="status">
              {state.busy && t('demo.busy')}
            </span>
          </div>
        )}
        <p className="tour-keys tour-wide-only">{t('demo.keys')}</p>
      </section>
    </>
  );
}

/** Felder, Knöpfe und scrollbare Tabellen brauchen Leertaste und Pfeile selbst. */
function usesKeysItself(event: KeyboardEvent): boolean {
  if (!(event.target instanceof Element)) return false;
  if (event.target.closest('input, select, textarea, [tabindex="0"]')) return true;
  return event.key === ' ' && event.target.closest('button, a, summary') !== null;
}

function toggleFullscreen(): void {
  // Verweigert der Browser das Vollbild, läuft die Tour einfach im Fenster weiter.
  const change = document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen();
  void change.catch(() => undefined);
}
