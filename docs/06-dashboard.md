# 06 · Dashboard (Prozessverantwortung)

**Zielgruppe:** Katrin Berger (Process Owner, `BOOKING_LEAD`). Geschäftsführung hat keinen eigenen Login (A3).
**Frage:** „Wo hakt es gerade – und warum?“
**Aktualisierung:** live per SSE; jede Kennzahl zeigt „Stand: hh:mm“.
**Zeitraum:** Standard letzte 30 Tage, umschaltbar 7 / 30 / 90 Tage.

## KPI 1 · Reisen je Prozessschritt + Ø Verweildauer (Engpass)

- **Datenbasis:** Tabelle `process_step_log` (Reise, Schritt-ID aus dem BPMN, betreten am, verlassen am), geschrieben bei jedem Engine-Ereignis.
- **Berechnung:** je Schritt (Aufgaben 1–10, Zahlung abwickeln)
  - _Anzahl_ = Reisen, die **jetzt** in diesem Schritt stehen (verlassen am = leer)
  - _Ø Verweildauer_ = Mittelwert (verlassen am − betreten am) der im Zeitraum abgeschlossenen Aufenthalte
- **Engpass:** Schritt mit der höchsten Ø Verweildauer unter den Schritten mit Anzahl > 0; markiert mit Text „Engpass“ + Symbol.
- **Darstellung:** horizontales Balkendiagramm in Prozessreihenfolge; Klick auf einen Balken → Liste der Reisen in diesem Schritt.

## KPI 2 · Anteil erfolgreicher Zahlungen

- **Datenbasis:** AuditLog-Einträge mit Zahlungs-Übergängen (A4: eine Zahlung kann mehrere Versuche haben).
- **Berechnung:** Anzahl Übergänge → _Bezahlt_ ÷ Anzahl Übergänge → (_Bezahlt_ oder _Abgelehnt_) im Zeitraum.
- **Ziel:** 97 % (aus dem Prototyp). Unter Ziel → Hinweis „unter Ziel“ (nicht nur Farbe).
- **Zusatz:** Aufschlüsselung nach Zahlart.

## KPI 3 · Dauer bis Buchungsbestätigung

- **Start:** „Angebot wählen & buchen“ (Gateway _Preislich in Ordnung?_ = Ja).
- **Ende:** Meilenstein _Reise gebucht_.
- **Berechnung:** Median und Mittelwert über alle Reisen, die im Zeitraum _Reise gebucht_ erreicht haben; zusätzlich Anzahl, die noch unterwegs sind.
- **Ziel:** 2 Tage (aus dem Prototyp).

## Liste offener Ausnahmen

| Art                                                     | Quelle   | Aktion                                    |
| ------------------------------------------------------- | -------- | ----------------------------------------- |
| Freigabe _Beantragt_                                    | Freigabe | „Entscheiden“ → M5                        |
| Fall _Offen_ / _Wird wiederholt_ / _Wartet auf Partner_ | Fall     | „Ansehen“ → Einzelfall (Katrin liest nur) |

Sortiert nach Abreise (früheste zuerst). Keine Zahlungsdetails, keine internen Notizen in der Liste.

## Testdaten

Der Seed enthält neben „Weekend Hamburg“ einige abgeschlossene und laufende Reisen (z. B. „Wien“, „Gardasee“ aus
Maske 4), damit die KPIs sinnvolle Werte zeigen. Die KPI-Berechnungen sind reine Funktionen in `packages/domain` und
werden mit festen Beispieldaten getestet.
