# Rechte-Matrix

Quelle: `Rechte-Matrix_Urlaubsreise_planen_und_buchen.pdf` und Auftrag Abschnitt 3.4. Rollen Partnermanagement und
Finanzen sind nicht Teil der App (A3).

**Durchsetzung:** ausschließlich im Backend, in der Policy-Schicht `packages/domain/policy`. Jede schreibende API prüft
**Rolle und Datenbezug** (eigene Reise, eigener Anteil, Reisestatus). Für jede Zelle gibt es Tests, auch für das, was
**nicht** erlaubt ist (Negativtests). Das UI blendet Knöpfe nur aus Komfortgründen aus – es ist kein Schutz.

## Matrix (C anlegen · R lesen · U ändern · D löschen · – kein Zugriff)

| Rolle                              | Reisende* | Partner | Reise  | Teilnahme* | Terminvorschlag | Angebot | Buchung      | Zahlung* | Fall* |
| ---------------------------------- | --------- | ------- | ------ | ---------- | --------------- | ------- | ------------ | -------- | ----- |
| Mitreisende/r `TRAVELER`           | CRUD¹     | R³      | R²     | CR·D⁶      | CRUD⁷           | R⁸      | R¹⁰          | CR¹¹     | –     |
| Organisator/in `ORGANIZER`         | CRUD¹     | R³      | CRUD²⁵ | CRUD⁶      | CRUD            | R       | CRU⁹¹³       | CR¹¹     | –     |
| Buchungsmanagement `BOOKING_STAFF` | R         | R       | R      | R          | –               | R       | RU (4 Augen) | R        | CRU   |
| Leitung `BOOKING_LEAD`             | R         | R       | R      | R          | –               | R       | RU (4 Augen) | R        | R     |
| Plattform/Agent `PLATFORM_AGENT`   | R         | R       | RU¹⁵   | RU         | R               | CRUD    | CRU          | RU       | CRU   |

\* personenbezogen

| Nr. | Einschränkung                                                                               | Umsetzung in der Policy                                                                                      |
| --- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| ¹   | nur das eigene Profil; von Mitreisenden nur den Namen                                       | DTO `TravelerPublic` (nur Name) für fremde Profile                                                           |
| ²   | nur Reisen mit eigener Teilnahme                                                            | Abfrage immer mit `participation.travelerId = me`; fremde Reise → **404** (nicht 403, verrät keine Existenz) |
| ³   | Name und Bewertung, nie Provisionssatz                                                      | DTO `PartnerPublic` ohne `commissionRate`                                                                    |
| ⁵   | löschen nur im Status „In Planung“                                                          | Reisestatus = `PLANNING`                                                                                     |
| ⁶   | beitreten, austreten, einladen, entfernen nur bis „Reise gebucht“                           | Reisestatus ∈ {`PLANNING`, `PLAN_FIXED`}; Organisator/in kann nicht austreten                                |
| ⁷   | eigene Vorschläge; abstimmen und löschen nur, solange die Abstimmung läuft                  | Status `PLANNING` und jetzt < _Abstimmung endet_; löschen/ändern nur eigene Vorschläge                       |
| ⁸   | nur das gewählte Angebot                                                                    | Mitreisende sehen erst nach der Wahl genau ein Angebot                                                       |
| ⁹   | löst die Buchung aus, die Plattform führt sie aus                                           | Kommando `selectOfferAndBook` legt nur den Auftrag an; Buchungen erzeugt die Engine (Service-Aufgaben 6/7)   |
| ¹⁰  | Status und Tickets, nicht Betrag und Provision                                              | DTO `BookingCustomer` ohne `amount`, `commission`                                                            |
| ¹¹  | nur eigener Anteil; Organisator/in sieht zusätzlich _wer_ bezahlt hat, ohne Zahlungsdetails | DTO `PaymentOwn` (eigener Anteil, Zahlart, Status) und `PaymentOverview` (Name + bezahlt ja/nein)            |
| ¹³  | nur stornieren, nur vor der Abreise                                                         | Übergang → _Storniert_, jetzt < Hinreise                                                                     |
| ¹⁵  | nur den Reisestatus                                                                         | Agent darf an der Reise nur `status` ändern                                                                  |

## Regeln entlang des Reisestatus

| Reisestatus        | darf ändern                                                                                                                                                                              | gesperrt                                                |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| In Planung         | Organisator/in: Reise anlegen/ändern/löschen, einladen/entfernen, Abstimmung schließen · Mitreisende: beitreten/austreten, Termine vorschlagen und abstimmen                             | Angebote, Buchung, Zahlung                              |
| Reiseplan steht    | Organisator/in: Budget ändern, Angebote vergleichen, Buchung auslösen · Plattform: Angebote erzeugen, Preis 30 Min. sichern                                                              | Terminvorschläge und Stimmen (nur lesen), Reise löschen |
| Reise gebucht      | Organisator/in: Treffpunkt, Treffzeit, Nachricht, Erinnerung, stornieren vor Abreise · Mitreisende: eigenen Anteil bezahlen · Buchungsmanagement: Fälle klären, Freigabe nur mit Leitung | Teilnahme (Austritt nur über Storno), Angebote          |
| Alle sitzen im Zug | Plattform setzt den Status – danach nur lesen                                                                                                                                            | alles für Kund:innen und Buchungsmanagement             |

> „Eigenen Anteil bezahlen“ ist laut Rechte-Matrix im Status _Reise gebucht_ erlaubt. In unserem Prozess wird bezahlt,
> **bevor** die Reise gebucht ist (Aufruf „Zahlung abwickeln“ im Status _Reiseplan steht_). Die Policy erlaubt das
> Bezahlen daher, solange die Zahlung _Offen_ ist – unabhängig vom Reisestatus.

## Vier-Augen-Prinzip

**Buchung trotz offener Zahlung freigeben:** Buchungsmanagement beantragt (Freigabe _Beantragt_), die Leitung erteilt
oder lehnt ab. Die entscheidende Person muss die Rolle `BOOKING_LEAD` haben **und** darf nicht die beantragende Person
sein. Freigabe erteilt → Plattform bestätigt die Buchungen, die Zahlung bleibt _Offen_ (Plattform streckt vor).

## Löschen

Buchung, Zahlung und Fall löscht **niemand** – dort ändert sich nur der Status. Die DB hat für diese Tabellen keine
DELETE-Routen; AuditLog ist nur anhängend.

## Interne Notizen

`Fall.interneNotiz` existiert nur in Backoffice-DTOs. Kunden-Endpunkte und Echtzeit-Ereignisse an Kund:innen enthalten
das Feld **nie** – geprüft durch einen Test, der alle Kunden-DTOs auf das Feld untersucht.

## Teststrategie

- Eine Tabelle `matrix.cases.ts` beschreibt jede Zelle (Rolle × Klasse × Aktion × Situation → erlaubt/verboten).
- Daraus generierte Vitest-Fälle prüfen die Policy direkt und über die API (`inject`): erlaubt → 2xx, verboten → 403/404.
