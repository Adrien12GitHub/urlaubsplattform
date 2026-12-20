# 01 · Personas

Quelle: `Personas_Urlaubsreise_planen_und_buchen.pdf`, Prototyp `prototype/prozesslandkarte.html`, Auftrag Abschnitt 3.2.
In der App sind alle Personas **Seed-Benutzer** mit Persona-Login (siehe ADR 0001).

| Persona                             | Rolle (Code)                                           | Lane im BPMN                 | Endgerät   | Sprache | Startet in der App bei                   |
| ----------------------------------- | ------------------------------------------------------ | ---------------------------- | ---------- | ------- | ---------------------------------------- |
| Lena Hoffmann, 24                   | Organisator/in (`ORGANIZER`)                           | Organisator/in + Reisegruppe | Smartphone | de      | „Meine Reisen“ → Reise „Weekend Hamburg“ |
| Sofía Martínez, 22                  | Mitreisende (`TRAVELER`)                               | Reisegruppe                  | Smartphone | **en**  | Einladung → Abstimmung                   |
| Jonas Keller, Mia Bauer, Paul Thiel | Mitreisende (`TRAVELER`)                               | Reisegruppe                  | Smartphone | de      | Einladung → Abstimmung                   |
| Mara Klein, 26                      | Buchungsmanagement (`BOOKING_STAFF`)                   | Buchungsmanagement           | Desktop    | de      | Backoffice → „Offene Fälle“              |
| Tobias Wagner, 38                   | Buchungsmanagement (`BOOKING_STAFF`)                   | Buchungsmanagement           | Desktop    | de      | Backoffice → „Offene Fälle“              |
| Katrin Berger, 45                   | Leitung Buchungsmgmt. / Process Owner (`BOOKING_LEAD`) | – (überwacht)                | Desktop    | de      | Dashboard                                |
| Buchungs-Agent                      | Plattform (`PLATFORM_AGENT`)                           | Buchungsplattform            | API        | –       | läuft im Hintergrund                     |

> Die Rolle ist **pro Reise** zu verstehen: Organisator/in bzw. Mitreisende/r ist man über die _Teilnahme_ an einer
> konkreten Reise. Lena ist in einer anderen Reise vielleicht Mitreisende. Backoffice-Rollen gelten global.

## Lena Hoffmann – Organisatorin (primäre Persona)

- **Ziel:** den Trip an einem Abend fertig organisieren – im Budget und so, dass alle zufrieden sind.
- **Frust:** viele Nachrichten im Gruppenchat, keiner entscheidet sich, Preise steigen während der Abstimmung, muss dem Geld hinterherlaufen.
- **Satz:** „Ich will doch nur, dass alle einmal auf ‚Passt' drücken – und dann ist gebucht.“
- **Folgen für die App:** Abstimmung direkt in der App, Abstimmungsende mit Frist, Preis 30 Min. gesichert, Organisatorin sieht _wer_ bezahlt hat (ohne Zahlungsdetails), Treffpunkt per Knopfdruck an alle.

## Sofía Martínez – Mitreisende (Randfall)

- **Ziel:** dabei sein, ohne übersetzen zu müssen; den eigenen Anteil mit der eigenen Karte zahlen.
- **Frust:** Plattform nur auf Deutsch, Zahlung mit spanischer Karte scheitert, versteht Ticket und Treffpunkt nicht.
- **Satz:** „I just want to know when and where we meet – and how I pay my part.“
- **Folgen für die App:** komplette Kundenansicht auf Englisch (inkl. Benachrichtigungen), „Problem melden“ direkt aus der Zahlung, neuer Zahlungslink und andere Zahlart möglich.

## Mara Klein / Tobias Wagner – Buchungsmanagement

- **Ziel:** Buchungen laufen automatisch durch, sie klären nur Ausnahmen; Provision wird korrekt erfasst.
- **Frust:** Bahn-Schnittstelle meldet Fehler, eine von fünf Zahlungen fehlt und die ganze Buchung hängt, Partner anrufen.
- **Satz (Tobias):** „Wenn eine Zahlung hängt, hängt die ganze Reise – und dann hängt sie bei mir.“
- **Mara** ist seit drei Wochen im Team und fragt: „Was ist mein nächster Schritt – und wer hilft mir?“ → die Fallansicht zeigt Vorschläge des Agenten und den Prozessschritt.
- **Folgen für die App:** Suche/Filter über Fälle, Fallansicht mit Zahlungs- und Buchungsstand, interne Notiz, Aktionen „Zahlungslink neu senden“, „Andere Zahlart“, „Freigabe beantragen“.

## Katrin Berger – Process Owner

- **Frage:** „Wo hakt es gerade – und warum?“
- **Folgen für die App:** Dashboard mit drei KPIs (Engpass je Prozessschritt, Anteil erfolgreicher Zahlungen, Dauer bis Buchungsbestätigung), Liste offener Ausnahmen, Einzelfall mit Verlauf/Audit, **Vier-Augen-Freigabe** (Maske 5, neu).

## Buchungs-Agent – Plattform

- **Ziel:** Routine erledigen, Ausnahmen früh erkennen, an Menschen übergeben.
- **Darf:** nur, was die Rechte-Matrix der Rolle `PLATFORM_AGENT` erlaubt – über **dieselben Kommandos** wie Menschen, jede Aktion mit Policy-Check, AuditLog und Idempotenz-Schlüssel.
- **Beispiele:** Erinnerung nach 24 Std. ohne Zahlung; nach 48 Std. oder vor Ablauf der Reservierung Übergabe an das Buchungsmanagement; Vorschlag „neuen Zahlungslink senden (EN)“ bei abgelehnter Karte.
