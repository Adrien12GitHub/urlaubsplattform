import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

/** Mehrere Meldungen kurz hintereinander (eine Aktion, mehrere Einträge) lösen nur ein Neuladen aus. */
const DEBOUNCE_MS = 150;
const REOPEN_MS = 5_000;

/**
 * Echtzeit: Der Server meldet per Server-Sent Events, dass sich etwas geändert hat; geladen wird über die normale,
 * rechtegeprüfte API. Nach jeder Unterbrechung laden alle Ansichten einmal neu.
 * Wechselt die Person, beginnt eine neue Verbindung mit deren Rechten.
 * @returns Zeitpunkt der letzten Aktualisierung (für die Ansage an Screenreader)
 */
export function useLiveUpdates(accountId: string | undefined): Date | null {
  const queryClient = useQueryClient();
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  useEffect(() => {
    if (!accountId) return;
    let source: EventSource | undefined;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    let reopen: ReturnType<typeof setTimeout> | undefined;
    let interrupted = false;

    const refresh = () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== 'me' });
        setUpdatedAt(new Date());
      }, DEBOUNCE_MS);
    };
    const connect = () => {
      source = new EventSource('/api/events');
      source.addEventListener('changed', refresh);
      source.addEventListener('ready', () => {
        if (interrupted) refresh();
        interrupted = false;
      });
      source.addEventListener('error', () => {
        interrupted = true;
        // Bei Netzfehlern verbindet der Browser selbst neu; nach einer Fehlerantwort (401, 502) gibt er auf.
        if (source?.readyState !== EventSource.CLOSED) return;
        void queryClient.invalidateQueries({ queryKey: ['me'] });
        reopen = setTimeout(connect, REOPEN_MS);
      });
    };
    connect();
    return () => {
      source?.close();
      clearTimeout(debounce);
      clearTimeout(reopen);
    };
  }, [accountId, queryClient]);

  return updatedAt;
}
