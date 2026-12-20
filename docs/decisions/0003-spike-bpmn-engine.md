# ADR 0003 · Ergebnis des Probelaufs (Spike) mit bpmn-engine

- **Status:** Vorgeschlagen – Entscheidung durch Adrien offen
- **Datum:** 2026-12-20
- **Bezug:** ADR 0001 (Option A mit Spike, Fallback Option B)

## Kontext

ADR 0001 verlangt einen Spike: unser BPMN (`docs/03-prozessmodell.bpmn`) mit `bpmn-engine` ausführen – Happy Path,
Fehlerereignis an „Zahlung abwickeln“, Zustand speichern und nach einem Neustart fortsetzen.
Getestet mit `bpmn-engine` 26.0.6, `bpmn-elements` 18.1.2, `bpmn-moddle` 10.4.0, Node 24.

## Befunde

| #   | Befund                                                                                                                                                                                                                   | Ergebnis | Lösung                                                                                             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- | -------------------------------------------------------------------------------------------------- |
| 1   | Nachrichtenflüsse zu **Black-Box-Pools** (Unterkunftsanbieter, Bahn …) bringen den Serialisierer zum Absturz                                                                                                             | ✗        | Beim Laden für die Engine entfernen (nicht ausführbar). Die BPMN-Datei bleibt vollständig.         |
| 2   | Die Engine startet **jeden** Prozess mit `isExecutable="true"` – „Zahlung abwickeln“ lief sofort los                                                                                                                     | ✗        | Aufgerufener Prozess `isExecutable="false"` (fachlich korrekt).                                    |
| 3   | Service-/Sendeaufgaben brauchen eine Implementierung                                                                                                                                                                     | –        | Standard-Attribut `implementation="${environment.services.<name>}"`.                               |
| 4   | Gateway-Bedingungen sehen von außen gesetzte `environment.output`-Werte nicht                                                                                                                                            | ✗        | Bedingung ruft einen Dienst: `${environment.services.alleZufrieden}` – **die Domäne entscheidet**. |
| 5   | Speichern (`getState`, ca. 45 KB JSON) und Fortsetzen in einer **neuen** Engine (`recover` + `resume`) mitten im Prozess                                                                                                 | ✓        | –                                                                                                  |
| 6   | Timer (48 Std.) behält nach dem Wiederherstellen sein Ablaufdatum                                                                                                                                                        | ✓        | –                                                                                                  |
| 7   | Happy Path bis „Alle sitzen im Zug“                                                                                                                                                                                      | ✓        | –                                                                                                  |
| 8   | **Fehler-Endereignis** im aufgerufenen Prozess wird vom angehefteten Fehlerereignis an der Aufruf-Aktivität **nicht gefangen**, Aufgabe 10 wird übersprungen                                                             | ✗        | siehe unten                                                                                        |
| 9   | Gleiches Muster als **eingebetteter Teilprozess**: Fehler wird nur gefangen, wenn er _sofort_ oder nach einem Timer entsteht – **nicht**, wenn er durch ein Signal von außen (Nachricht, Benutzeraufgabe) ausgelöst wird | ✗        | –                                                                                                  |
| 10  | Unterbrechendes **angeheftetes Nachrichtenereignis** an der **Aufruf-Aktivität** führt zu Aufgabe 10, die Aufruf-Aktivität bleibt aber als „Zombie“ aktiv – der Prozess endet nie                                        | ✗        | –                                                                                                  |
| 11  | Unterbrechende **angeheftete Nachrichten- und Timer-Ereignisse** an einem **eingebetteten Teilprozess**                                                                                                                  | ✓        | Happy Path und Fehlerpfad, Neustart vor jedem Schritt, Prozess endet sauber                        |

## Optionen

**A′ – bpmn-engine behalten, Ausnahme anders modellieren (empfohlen).**
„Zahlung abwickeln“ wird ein **eingebetteter Teilprozess** (statt Aufruf-Aktivität). Statt des angehefteten
Fehlerereignisses hängen zwei unterbrechende Ereignisse daran: **Nachricht „Supportfall eröffnet“** und
**Timer „48 Std. ohne vollständige Zahlung“** → Aufgabe 10. Fachlich gleichwertig (beide brechen „Zahlung abwickeln“ ab
und übergeben an das Buchungsmanagement), sichtbar im Modell, ausführbar und getestet (Befund 11).
_Nachteil:_ Abweichung von v0.3 („Aufruf-Aktivität“, „angeheftetes Fehlerereignis“) – in der Präsentation erklärbar
als „die Ausnahme hat zwei konkrete Auslöser, die wir direkt modellieren“.

**B – eigener Prozessautomat (Fallback aus ADR 0001).** BPMN nur zur Anzeige. Volle Kontrolle, aber keine echte
Ausführung des Modells – schwächer für das Fach.

**A″ – Aufruf-Aktivität + Fehlerereignis behalten und Fehler in der Bibliothek umgehen/melden.** Unklarer Aufwand,
abhängig von einer Ein-Personen-Bibliothek. Nicht empfohlen.

## Entscheidung

Offen – Empfehlung **A′**.
