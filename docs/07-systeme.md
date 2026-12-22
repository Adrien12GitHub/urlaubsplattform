# 07 · Systeme und Schnittstellen

Alle Fremdsysteme sind **Simulationen** im API-Prozess (ADR 0001) mit konfigurierbarer Fehlerinjektion. Aufrufe an
Fremdsysteme laufen über die **Outbox**: Der Eintrag entsteht in derselben DB-Transaktion wie die fachliche Änderung,
ein Worker sendet ihn danach. So geht nichts verloren und nichts wird doppelt ausgeführt.

## Übersicht

| System                      | Rolle im Prozess                                      | Schnittstelle (Mock)                                                                                      | Aufgerufen von                             |
| --------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Reiseplattform (unsere App) | Web-App, API, Prozess-Engine, Agent                   | REST + SSE                                                                                                | Kund:innen, Backoffice                     |
| Unterkunfts-API             | Reservieren, Bestätigen, Stornieren                   | `POST /mock/accommodation/reservations`, `…/{id}/confirm`, `…/{id}/cancel`                                | Service-Aufgaben 6, „Buchungen bestätigen“ |
| Bahn-Schnittstelle          | Tickets reservieren, bestätigen, stornieren           | `POST /mock/rail/tickets`, `…/{id}/confirm`, `…/{id}/cancel`                                              | Service-Aufgaben 7, „Buchungen bestätigen“ |
| Zahlungsdienstleister       | Zahlungslink erzeugen, Ergebnis per Webhook           | `POST /mock/payments/links` → Link auf Mock-Zahlseite; Webhook `POST /api/webhooks/payments`              | Aufruf „Zahlung abwickeln“                 |
| Benachrichtigung            | E-Mail/Push in DE/EN                                  | lokal: SMTP an **Mailpit** (Docker); live: Log + Ansicht „Postausgang“                                    | Sendeaufgaben, Agent                       |
| Provisionsabrechnung        | empfängt „Reise gebucht“ mit Buchungsdaten            | Outbox-Nachricht `TRIP_BOOKED` (nur protokolliert, Folgeprozess)                                          | Nachrichtenereignis „Reise gebucht“        |
| Prozess-Engine              | führt `03-prozessmodell.bpmn` aus                     | `bpmn-engine`, Zustand je Reise in Postgres                                                               | API                                        |
| KI-Agent                    | regelbasiert; Vorschläge, erlaubte Aktionen, Übergabe | interne Kommandos (gleiche Policy wie Menschen); optional LLM hinter Feature-Flag, nur für Formulierungen | Zeitplan + Ereignisse                      |
| Datenbank                   | PostgreSQL 17                                         | Prisma                                                                                                    | API                                        |

## Fehlerinjektion

Konfiguration je Mock über Seed-Daten bzw. eine Backoffice-Demo-Einstellung (nur im Demo-Modus sichtbar):

| Mock             | Fehler              | Auslöser                                                                             | Erwartete Reaktion der App                                                                                 |
| ---------------- | ------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Zahlung          | **Karte abgelehnt** | Reisende mit Flag `declineCard` (Sofía im Seed) oder Testkarte `4000 0000 0000 0002` | Zahlung → _Abgelehnt_, Sofía sieht „Payment declined“ + „Report a problem“, Agent schlägt neuen Link vor   |
| Zahlung          | Webhook doppelt     | Mock sendet denselben Webhook zweimal                                                | Idempotent: zweiter Webhook ändert nichts (Event-ID)                                                       |
| Zahlung          | Webhook verspätet   | Verzögerung n Sek.                                                                   | Status bleibt _Offen_, UI zeigt „wird geprüft“                                                             |
| Unterkunft       | ausgebucht          | Angebot mit Flag `soldOut`                                                           | M2-Fehlerzustand, Liste aktualisiert                                                                       |
| Unterkunft       | bestätigt nicht     | Flag `noConfirm`                                                                     | Fall _Wartet auf Partner_                                                                                  |
| Bahn             | Timeout             | Fehlerrate x % oder Flag `timeout`                                                   | Wiederholung mit Backoff (1, 5, 15 Min.); Fall _Wird wiederholt_; nach 3 Versuchen Fall _Offen_ (A12, A15) |
| Benachrichtigung | Versand scheitert   | Flag `smtpDown`                                                                      | Outbox wiederholt; nichts geht verloren                                                                    |

## Webhook-Sicherheit

Der Zahlungs-Webhook ist mit einem geteilten Geheimnis signiert (HMAC-SHA256, Header `X-Signature`); das Geheimnis
steht nur in `.env`. Unsignierte oder falsch signierte Aufrufe → 401.

## Idempotenz

- Jedes schreibende Kommando akzeptiert einen Header `Idempotency-Key`. Wiederholung mit demselben Schlüssel liefert
  die gespeicherte Antwort und ändert nichts.
  - Antwort der Wiederholung mit Header `Idempotency-Replayed: true`; läuft die erste Anfrage noch → 409; derselbe
    Schlüssel für eine andere Anfrage → 422; Einträge verfallen nach 24 Std. (A48).
  - Die Oberfläche schickt je Kommando einen Schlüssel mit und wiederholt bei Netzfehlern mit demselben; ein
    Doppelklick löst nur eine Anfrage aus.
  - Grenze: Stürzt der Server zwischen Änderung und gespeicherter Antwort ab, darf der Schlüssel nach einer Minute
    erneut laufen. Dann schützen Statusautomaten und Prozessversion vor doppelter Wirkung.
- Agentenaktionen erzeugen den Schlüssel deterministisch (Regel + Entität + Zeitfenster), z. B.
  `reminder:payment:<zahlungsId>:24h`.
- Outbox-Einträge und Webhooks haben ebenfalls eindeutige Schlüssel (Unique-Constraint in der DB).

## Datenschutz in Logs

Keine personenbezogenen Daten in Anwendungs-Logs (nur IDs). E-Mail-Adressen erscheinen nur im Postausgang/Mailpit.
Zahlungsdaten (Kartennummer) speichert die App **nie** – der Mock gibt nur Ergebnis und Zahlart zurück.
