# 03 · Prozessmodell

**Prozess:** Urlaubsreise über die Plattform planen und buchen · **Process Owner:** Leitung Buchungsmanagement
**Start:** „Wir fahren weg“ · **Ende:** „Alle sitzen im Zug“
**Datei:** [`03-prozessmodell.bpmn`](03-prozessmodell.bpmn) – Version **1.0 (App)**, abgeleitet aus v0.3 (Prototyp).
Öffnen mit [demo.bpmn.io](https://demo.bpmn.io) oder Camunda Modeler; in der App wird es mit `bpmn-js` angezeigt und
mit `bpmn-engine` ausgeführt (ADR 0001).

## Lanes

| Lane               | Wer                                               | Aufgaben                                                         |
| ------------------ | ------------------------------------------------- | ---------------------------------------------------------------- |
| Reisegruppe        | alle Teilnehmenden (Organisator/in + Mitreisende) | 1–4, 9                                                           |
| Organisator/in     | Organisator/in der Reise                          | 5, 8                                                             |
| Buchungsplattform  | Plattform / Buchungs-Agent                        | 6, 7, Zahlung abwickeln, Buchungen bestätigen, Treffpunkt senden |
| Buchungsmanagement | Backoffice (Mara, Tobias)                         | 10                                                               |

Externe Pools (Black Box): Unterkunftsanbieter, Bahnunternehmen, Provisionsabrechnung, Benachrichtigungsdienst.
Der Zahlungsdienstleister erscheint im Teilprozess „Zahlung abwickeln“.

## Elemente

Typ: 👤 Benutzeraufgabe (User Task) · ⚙️ Service-Aufgabe · ✉️ Sendeaufgabe / Nachrichtenereignis · ✋ manuelle Aufgabe ·
➕ Teilprozess · ⏱ Timer

| Nr. | Element                                      | Typ             | Lane               | Maske         | Was die App tut                                                                                                                                                           | Reisestatus danach     |
| --- | -------------------------------------------- | --------------- | ------------------ | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| –   | Wir fahren weg                               | Start           | Reisegruppe        | Startformular | Organisator/in legt die Reise an                                                                                                                                          | In Planung             |
| 1   | Reisedatum auswählen                         | 👤              | Reisegruppe        | M1, Schritt 1 | Terminvorschläge machen und abstimmen                                                                                                                                     |                        |
| 2   | Reisedauer auswählen                         | 👤              | Reisegruppe        | M1, Schritt 2 | Dauer aus Von/Bis bestätigen (A7)                                                                                                                                         |                        |
| 3   | Reiseziel auswählen                          | 👤              | Reisegruppe        | M1, Schritt 3 | Ziel aus dem Startformular bestätigen (A7)                                                                                                                                |                        |
| 4   | Mögliche Aktivitäten überlegen               | 👤              | Reisegruppe        | M1, Schritt 4 | Ideen als Freitext sammeln (A7)                                                                                                                                           |                        |
| –   | Sind alle zufrieden?                         | XOR             | Reisegruppe        | –             | Ja: Organisator/in schließt die Abstimmung und wählt einen Termin. Nein: Abstimmung erneut geöffnet (A8)                                                                  |                        |
| –   | Reiseplan steht                              | Meilenstein     | Organisator/in     | –             | Hinreise/Rückreise gesetzt, Plattform erzeugt Angebote (Preis 30 Min. gesichert)                                                                                          | **Reiseplan steht**    |
| 5   | Angebote vergleichen                         | 👤              | Organisator/in     | M2            | Angebote lesen (Datenspeicher _Angebotskatalog_), Budget anpassen                                                                                                         |                        |
| –   | Preislich in Ordnung?                        | XOR             | Organisator/in     | M2            | Ja: „Angebot wählen & buchen“. Nein: Budget erhöht → zurück zu 5 (A9)                                                                                                     |                        |
| 6   | Unterkunft buchen                            | ⚙️              | Buchungsplattform  | –             | Reservierung beim Unterkunfts-Mock (Outbox) → Buchung _Reserviert_ (A6)                                                                                                   |                        |
| 7   | Zugticket für alle buchen                    | ⚙️              | Buchungsplattform  | –             | Reservierung beim Bahn-Mock → Buchung _Reserviert_                                                                                                                        |                        |
| –   | Zahlung abwickeln                            | ➕              | Buchungsplattform  | –             | eingebetteter Teilprozess (unten)                                                                                                                                         |                        |
| –   | Supportfall eröffnet                         | ✉️ angeheftet   | Buchungsplattform  | –             | Ausnahme, unterbricht die Zahlung: Übergabe an das Buchungsmanagement                                                                                                     |                        |
| –   | 48 Std. ohne vollständige Zahlung            | ⏱ angeheftet    | Buchungsplattform  | –             | Ausnahme, unterbricht die Zahlung: Übergabe an das Buchungsmanagement                                                                                                     |                        |
| 10  | Fehlgeschlagene Buchung klären               | 👤              | Buchungsmanagement | M4 (+ M5)     | Fall bearbeiten: neuer Zahlungslink, andere Zahlart, Freigabe beantragen. **Abgeschlossen**, wenn alle Anteile bezahlt sind **oder** die Leitung die Freigabe erteilt hat |                        |
| –   | Buchungen bestätigen                         | ⚙️              | Buchungsplattform  | –             | Plattform bestätigt Unterkunft und Bahn beim Partner → _Bestätigt_ (A6)                                                                                                   |                        |
| –   | Reise gebucht                                | ✉️ Nachricht    | Buchungsplattform  | –             | Nachricht „Buchungsdaten“ an die Provisionsabrechnung (Outbox) – hier entsteht die Provision                                                                              | **Reise gebucht**      |
| 8   | Treffpunkt und Uhrzeit festlegen             | 👤              | Organisator/in     | M3            | Treffpunkt, Uhrzeit (vor der Abfahrt!), Nachricht, Erinnerung                                                                                                             |                        |
| –   | Treffpunkt an alle senden                    | ✉️ Sendeaufgabe | Buchungsplattform  | –             | Benachrichtigung an alle in ihrer Sprache (A11)                                                                                                                           |                        |
| 9   | Am Bahnhof treffen und in den Zug einsteigen | ✋              | Reisegruppe        | –             | Plattform schließt die Aufgabe zur Abfahrtszeit (A10)                                                                                                                     |                        |
| –   | Alle sitzen im Zug                           | Ende            | Reisegruppe        | –             |                                                                                                                                                                           | **Alle sitzen im Zug** |

## Teilprozess „Zahlung abwickeln“ mit Ausnahmen

```mermaid
flowchart LR
  subgraph Z[Zahlung abwickeln]
    S((Buchungen<br/>reserviert)) --> T[/"✉️ Zahlungslinks an alle senden<br/>(ein Anteil je Teilnahme)"/]
    T --> A(("✉️ Alle Anteile<br/>bezahlt")) --> E1((Zahlung<br/>abgewickelt))
  end
  E1 --> B["⚙️ Buchungen bestätigen"]
  Z -. "✉️ Supportfall eröffnet<br/>(unterbrechend)" .-> T10["👤 10 · Fehlgeschlagene<br/>Buchung klären"]
  Z -. "⏱ 48 Std. ohne vollständige<br/>Zahlung (unterbrechend)" .-> T10
  T10 -- geklärt --> B
```

- Für jede Teilnahme entsteht eine Zahlung (_Offen_) mit Anteil = /Preis pro Person; der Zahlungslink geht in der Sprache der Reisenden raus.
- Der Webhook des Zahlungs-Mocks setzt _Bezahlt_ oder _Abgelehnt_. Sind alle _Bezahlt_ → Nachricht „Alle Anteile bezahlt“.
- Eine abgelehnte Zahlung allein bricht den Prozess **nicht** ab – die Person kann erneut zahlen. Der Agent erinnert nach 24 Std. (Regel aus dem Prototyp).
- **Ausnahme:** Zwei unterbrechende angeheftete Ereignisse beenden „Zahlung abwickeln“ und übergeben an das
  Buchungsmanagement (Aufgabe 10): (a) ein **Supportfall** zur Reise wird eröffnet (z. B. Sofía meldet ihr Problem),
  (b) nach **48 Std.** ist nicht alles bezahlt. Den Timer setzt ein Job fort, der jede Minute und nach jedem Server-Start
  fällige Fristen prüft – auch wenn der Server zwischendurch geschlafen hat.

## Abweichungen von v0.3 (für die Präsentation)

| Änderung                                                                                                                                                                                   | Warum                                                                                                                                                           | Annahme |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| Neue Service-Aufgabe „Buchungen bestätigen“ zwischen Zahlung und „Reise gebucht“                                                                                                           | 6/7 reservieren nur; bestätigt wird erst nach Zahlung bzw. Freigabe (Maske 4: „reserviert bis 18:00“)                                                           | A6      |
| Neue Sendeaufgabe „Treffpunkt an alle senden“ nach Aufgabe 8                                                                                                                               | Auftrag fordert eine Send Task; macht die Benachrichtigung im Modell sichtbar                                                                                   | A11     |
| Eigene Lane „Buchungsmanagement“ für Aufgabe 10                                                                                                                                            | im Prototyp „Buchungsplattform (Buchungsmanagement)“ – eigene Lane ist klarer                                                                                   | –       |
| „Zahlung abwickeln“ als eingebetteter Teilprozess statt Aufruf-Aktivität; Ausnahme über zwei angeheftete Ereignisse (Nachricht „Supportfall eröffnet“, Timer 48 Std.) statt Fehlerereignis | gleicher fachlicher Ablauf, benennt die konkreten Auslöser; die Variante mit Fehlerereignis lässt sich mit `bpmn-engine` nicht zuverlässig ausführen (ADR 0003) | –       |
| Aufgabe 9 wird von der Plattform zur Abfahrtszeit geschlossen                                                                                                                              | manuelle Aufgaben hat die Engine nicht von selbst                                                                                                               | A10     |

Nicht übernommen aus dem Prototyp: Zukunftsideen „Wochenende vorschlagen lassen (KI)“ und „Split-Payment“.

## Zusammenspiel Engine ↔ Domäne (ADR 0001)

1. Die **Domäne** (Statusautomaten, Policy) ist die fachliche Wahrheit. Ein Kommando wie `closeVote` prüft Rolle,
   Datenbezug und Übergang, ändert Entitäten und schreibt das AuditLog.
2. Danach signalisiert die API der **Engine** die zugehörige Benutzeraufgabe (z. B. Aufgabe 1 abgeschlossen).
   Engine-Zustand wird in derselben Transaktion gespeichert.
3. Erreicht die Engine eine Service- oder Sendeaufgabe, ruft sie den Dienst aus `implementation`
   (z. B. `${environment.services.reserveAccommodation}`). Der Dienst erzeugt nur einen **Auftrag**; der
   `ProcessRunner` speichert ihn in derselben Transaktion wie den Engine-Zustand (**Outbox**). Ein Worker ruft danach
   den Mock auf; Fehler (z. B. Bahn-Timeout) behandelt die Domäne als Fall, nicht die Engine.
4. Jede Änderung erzeugt ein **Echtzeit-Ereignis** (SSE), gefiltert nach Empfänger und Rechte-Matrix.

Bedingungen an den Gateways rufen Dienste der Domäne: `${environment.services.alleZufrieden}` bzw.
`${environment.services.angebotGewaehlt}` – **die Domäne entscheidet**, die Engine fragt nur. „Nein“ ist jeweils
der Default-Fluss.

## Prüfung

`bpmn-moddle` liest die Datei ohne Warnungen, jedes Element hat Diagramm-Koordinaten (geprüft am 2026-12-20).
Ausführung: `apps/api/src/process/` lädt **diese Datei** (keine Kopie) und wird in `apps/api/test/process-runner.test.ts`
mit Happy Path, Supportfall, abgelaufener Frist, Neustart nach jedem Schritt und gleichzeitigen Anfragen getestet.
Entscheidung zur Modellierung der Ausnahme: [ADR 0003](decisions/0003-spike-bpmn-engine.md).
