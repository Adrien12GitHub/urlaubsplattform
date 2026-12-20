# ADR 0002 · Fachliche Annahmen für die App (Abgleich Unterlagen ↔ Auftrag)

- **Status:** Angenommen am 2026-12-20 durch Adrien
- **Datum:** 2026-12-20

## Kontext

Die Unterlagen aus der Übung (Domänenmodell, Rechte-Matrix, Masken, Personas, BPMN v0.2/v0.3, Prototyp) und der
Auftrag `docs/CLAUDE_CODE_PROMPT.md` widersprechen sich an einigen Stellen oder lassen Lücken, die für eine
ausführbare App geschlossen werden müssen. Regel: **Der Auftrag ist neuer und gewinnt**, die Übungsunterlagen bleiben
die fachliche Grundlage. Jede Annahme hat eine ID, auf die die übrigen Dokumente verweisen.

## Annahmen

| ID | Thema | Unterlagen sagen | Auftrag sagt | Annahme für die App |
|---|---|---|---|---|
| A1 | Zahlart | Kreditkarte, Lastschrift, Überweisung | Karte, PayPal, Überweisung | **Karte, PayPal, Überweisung** (Auftrag). Lastschrift entfällt – sie bräuchte eine IBAN, die wir nicht speichern wollen. |
| A2 | Sprache | Deutsch, Englisch, Spanisch | de, en | **de, en**. Spanisch ist vorbereitet (i18n-Schlüssel), aber nicht übersetzt. Sofía nutzt Englisch. |
| A3 | Rollen | zusätzlich Partnermanagement, Finanzen, Geschäftsführung | fünf Rollen | **Nur die fünf Rollen des Auftrags.** Partnermanagement/Finanzen sind Nachbarprozesse (Partner pflegen, Provision abrechnen) und nicht Teil der App; die Vier-Augen-Stelle ① „Provisionssatz ändern“ entfällt. Partner und Provisionssätze kommen aus den Seed-Daten. Geschäftsführung: kein eigener Login; das Dashboard ist für die Leitung. |
| A4 | Zahlung nach Ablehnung | „Abgelehnt → neue Zahlung“ | „Abgelehnt → Offen bei neuem Zahlungslink“ | **Dieselbe Zahlung geht Abgelehnt → Offen.** Jeder Versuch steht im AuditLog; daraus wird die KPI „Anteil erfolgreicher Zahlungen“ berechnet (siehe `06-dashboard.md`). |
| A5 | Wohin zahlt die Gruppe? | offene Frage im BPMN („an Plattform oder Partner?“) | – | **An die Plattform.** Sie bezahlt die Partner und behält die Provision. Nur so kann „Buchung trotz offener Zahlung freigeben“ (Plattform streckt Geld vor) Sinn ergeben. |
| A6 | Reihenfolge Buchen / Zahlen | BPMN: Unterkunft und Zug buchen → Zahlung abwickeln; Maske 4: „reserviert bis 18:00“ | – | Aufgaben 6 und 7 **reservieren** (Buchungsstatus *Reserviert*, mit *Reserviert bis*). Nach erfolgreicher Zahlung oder Vier-Augen-Freigabe **bestätigt** die Plattform beide Buchungen (neue Service-Aufgabe „Buchungen bestätigen“) → *Bestätigt*. |
| A7 | Aufgaben 1–4 der Reisegruppe | vier Benutzeraufgaben (Datum, Dauer, Ziel, Aktivitäten); Domänenmodell kennt nur *Terminvorschlag* | Startformular enthält Ziel und Zeitraum-Vorschläge | Die App zeigt die vier Aufgaben als **vier Schritte einer Maske** („Step 1 of 4“ wie in Maske 1). Schritt 1 *Termine*: echte Abstimmung über Terminvorschläge. Schritt 2 *Dauer*: ergibt sich aus Von/Bis, nur bestätigen. Schritt 3 *Ziel*: aus dem Startformular, nur bestätigen. Schritt 4 *Aktivitäten*: optionale Freitextideen (neues Attribut `Reise.aktivitaeten`, Liste von Texten). Im BPMN bleiben die vier Aufgaben sichtbar; die Engine schließt sie nacheinander ab. **→ Bitte bestätigen.** |
| A8 | Gateway „Sind alle zufrieden?“ | – | – | Die Organisatorin schließt die Abstimmung und wählt einen Terminvorschlag → **Ja**; der Termin wird zu Hinreise/Rückreise der Reise. Öffnet sie die Abstimmung erneut → **Nein**. Spätestens bei *Abstimmung endet* wird der Vorschlag mit den meisten Zusagen vorgeschlagen (nicht automatisch gewählt). |
| A9 | Gateway „Preislich in Ordnung?“ | Maske 2: „Budget erhöhen“, „Anderes Wochenende ansehen“ | – | **Ja** = „Angebot wählen & buchen“. **Nein** = Budget erhöhen (zurück zum Vergleich). „Anderes Wochenende“ ist ein Rücksprung zur Abstimmung und **nicht** im MVP. |
| A10 | Aufgabe 9 und Ende „Alle sitzen im Zug“ | manuelle Aufgabe; Plattform setzt den Status | – | Die **Plattform** schließt Aufgabe 9 zur Abfahrtszeit des Zuges (Scheduler). Für die Demo gibt es einen Knopf „Abfahrt simulieren“ (nur Demo-Modus). |
| A11 | Benachrichtigung nach Treffpunkt | im BPMN v0.3 nicht eigenständig | „Send Task“ | Eigene **Sendeaufgabe „Treffpunkt an alle senden“** nach Aufgabe 8. |
| A12 | Fehler bei Partner-Schnittstellen | Maske 4: „Bahn-Schnittstelle: Timeout – Wird wiederholt“ | – | Service-Aufgaben wiederholen automatisch (Outbox). Scheitert ein Aufruf mehrfach, legt die Plattform einen Fall an (*Wird wiederholt*), der Prozess wartet. **Kein** eigener BPMN-Pfad; das Fehlerereignis am „Zahlung abwickeln“ bleibt für Zahlungsprobleme. |
| A13 | Personas Buchungsmanagement | Tobias Wagner (Maske 4) | Mara Klein (bzw. Tobias Wagner) | Beide bekommen einen Login mit Rolle `BOOKING_STAFF`. Mara ist im E2E-Test die bearbeitende Person. |
| A14 | Buchungsstatus | zusätzlich *Fehlgeschlagen → Bestätigt* (Buchungsmanagement nach Klärung) | Reserviert → Bestätigt \| Fehlgeschlagen \| Storniert | Übergänge des Auftrags **plus** Fehlgeschlagen → Bestätigt. |
| A15 | Fallstatus-Übergänge | Offen → Wird wiederholt (Plattform), → Wartet auf Partner, → Erledigt (Buchungsmanagement) | Offen → Wird wiederholt \| Wartet auf Partner → Erledigt | Siehe Automat in `02-domaenenmodell.md`; zusätzlich *Wird wiederholt → Offen*, wenn die automatische Wiederholung aufgibt. |
| A17 | Preis „Weekend Hamburg“ | Maske 2: „Gesamt 575 € · 115 € p. P.“ inkl. Bahn; Maske 4: 4 Anteile = 460 € | „Hostel Altona 575 € (115 € p. P.) + ICE 512 58 € p. P.“ | **575 € sind der Gesamtpreis inkl. Bahn**, Anteil 115 € p. P. (sonst 173 € p. P. und nicht „im Budget“ von 120 €). Unterkunftspreis 285 €, Bahn 5 × 58 € = 290 €. |
| A18 | Wann wird bezahlt? | Rechte-Matrix S. 2: „eigenen Anteil bezahlen“ unter *Reise gebucht* | Prozess: Zahlung abwickeln **vor** „Reise gebucht“ | Bezahlen ist erlaubt, solange die eigene Zahlung *Offen* ist – unabhängig vom Reisestatus. Der Prozess (BPMN) gewinnt gegenüber der Zustandsfolie. |
| A16 | Technische IDs | „Fall #2041 bewusst nicht modelliert“ | – | Im Fachmodell bleibt es so. In der Datenbank hat jede Entität eine technische ID; Fälle und Reisen bekommen zusätzlich eine **lesbare Nummer** (#2041) für Backoffice und Suche. |

## Konsequenzen

- Das ausführbare BPMN-Modell ist **Version 1.0 (App)**, abgeleitet aus v0.3. Die Abweichungen (A6, A10, A11) sind
  in `03-prozessmodell.md` als Liste aufgeführt, damit sie in der Präsentation erklärbar sind.
- A7 ergänzt das Domänenmodell um genau ein Attribut (`Reise.aktivitaeten`).
