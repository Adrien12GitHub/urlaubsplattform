# 02 · Domänenmodell

Quelle: `Domaenenmodell_Urlaubsreise_planen_und_buchen.pdf` (8 Klassen, 1 Assoziationsklasse, 10 Beziehungen,
8 Wertelisten), ergänzt um die App-Klassen aus dem Auftrag. Abweichungen sind mit Annahmen aus
`decisions/0002-fachliche-annahmen.md` (A1 …) gekennzeichnet. Code-Bezeichner laut Glossar.

## Klassendiagramm

```mermaid
classDiagram
  direction LR
  class Reisende["Reisende · Traveler"] {
    <<Stammdaten · pers.-bez.>>
    Name
    E-Mail
    Sprache
  }
  class Partner {
    <<Stammdaten>>
    Name
    Art : Leistungsart
    Bewertung
    Provisionssatz
  }
  class Reise["Reise · Trip"] {
    <<Bewegungsdaten>>
    Titel
    Ziel
    Hinreise
    Rückreise
    Budget pro Person
    Abstimmung endet
    Aktivitäten (A7)
    Treffpunkt
    Treffzeit
    Nachricht an Gruppe
    Erinnerung vorher
    Status : Reisestatus
  }
  class Teilnahme["Teilnahme · Participation"] {
    <<Assoziationsklasse · pers.-bez.>>
    Rolle
    Treffpunkt gelesen
  }
  class Terminvorschlag["Terminvorschlag · DateProposal"] {
    Von
    Bis
    /Zusagen
  }
  class Angebot["Angebot · Offer"] {
    Zimmer
    Unterkunftspreis
    Zug
    Abfahrt
    Ankunft
    Gleis
    Bahnpreis pro Person
    Preis gesichert bis
    /Gesamtpreis
    /Preis pro Person
    /Im Budget
  }
  class Buchung["Buchung · Booking"] {
    Art : Leistungsart
    Betrag
    Reserviert bis
    Status : Buchungsstatus
    /Provision
  }
  class Zahlung["Zahlung · Payment"] {
    <<pers.-bez.>>
    Anteil
    Zahlart
    Bezahlt am
    Status : Zahlungsstatus
  }
  class Fall["Fall · SupportCase"] {
    <<pers.-bez.>>
    Problem
    Erstellt am
    Interne Notiz
    Status : Fallstatus
  }

  Reisende "2..*" -- "0..*" Reise : nimmt teil an
  Teilnahme .. Reise : Assoziationsklasse
  Reise "1" -- "0..*" Terminvorschlag : hat
  Reisende "0..*" -- "0..*" Terminvorschlag : stimmt für
  Reise "1" -- "0..*" Angebot : erhält
  Partner "1..2" -- "0..*" Angebot : liefert
  Angebot "1" -- "0..2" Buchung : führt zu
  Buchung "0..*" -- "1" Partner : geht an
  Reisende "1" -- "0..*" Zahlung : leistet
  Reise "1" -- "0..*" Zahlung : bezahlt
  Reise "1" -- "0..*" Fall : betrifft
```

> Mermaid kennt keine echte Assoziationsklasse; _Teilnahme_ hängt fachlich an der Beziehung „nimmt teil an“.
> Die Stimme (_Vote_) ist im Fachmodell die Beziehung „stimmt für“ und wird in der DB eine eigene Tabelle.

## Beziehungen (laut vorlesen)

1. Eine Reisende nimmt an beliebig vielen Reisen teil; an einer Reise nehmen **mindestens zwei** Reisende teil. Rolle und „Treffpunkt gelesen“ hängen an der Teilnahme.
2. Eine Reise hat beliebig viele Terminvorschläge; jeder gehört zu genau einer Reise.
3. Eine Reisende stimmt für beliebig viele Terminvorschläge; für einen Vorschlag stimmen beliebig viele Reisende.
4. Eine Reise erhält beliebig viele Angebote; jedes Angebot gilt für genau eine Reise.
5. Ein Partner liefert beliebig viele Angebote; ein Angebot kommt von **ein bis zwei** Partnern (Unterkunft und Bahn).
6. Ein Angebot führt zu **null bis zwei** Buchungen; jede Buchung entsteht aus genau einem Angebot.
7. Eine Buchung geht an genau einen Partner; ein Partner erhält beliebig viele Buchungen.
8. Eine Reisende leistet beliebig viele Zahlungen; jede Zahlung kommt von genau einer Reisenden.
9. Eine Zahlung bezahlt einen Anteil an genau einer Reise; eine Reise wird durch beliebig viele Zahlungen bezahlt.
10. Ein Fall betrifft genau eine Reise; eine Reise kann beliebig viele Fälle haben.

**Invarianten, die die App zusätzlich durchsetzt**

- Pro Reise genau **eine** Teilnahme mit Rolle Organisator/in.
- Pro Reise und Reisender höchstens **eine** Zahlung (Anteil); die Summe der Anteile = Gesamtpreis des gewählten Angebots.
- Pro Reise höchstens **ein gewähltes** Angebot; nur dieses führt zu Buchungen.
- _Preis gesichert bis_ = Erzeugung des Angebots + 30 Min.; „Angebot wählen & buchen“ nach Ablauf ist nicht möglich (→ Angebot neu erzeugen).

## Abgeleitete Attribute (`/`)

| Attribut                    | Berechnung                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Terminvorschlag · /Zusagen  | Anzahl Stimmen für den Vorschlag                                                                                   |
| Angebot · /Gesamtpreis      | Unterkunftspreis + Bahnpreis pro Person × Anzahl Teilnahmen                                                        |
| Angebot · /Preis pro Person | /Gesamtpreis ÷ Anzahl Teilnahmen (kaufmännisch auf Cent gerundet; Rundungsrest trägt der Anteil der Organisatorin) |
| Angebot · /Im Budget        | /Preis pro Person ≤ Reise · Budget pro Person                                                                      |
| Buchung · /Provision        | Betrag × Provisionssatz des Partners                                                                               |

Beispiel „Weekend Hamburg“ (A17): Laut Maske 2 sind **575 € gesamt = 115 € p. P. inklusive Bahn**; Maske 4 bestätigt
das („4 von 5 Anteilen bezahlt (460 €)“ = 4 × 115 €). Der Bahnpreis von 58 € p. P. ist enthalten, der
Unterkunftspreis ist daher 575 € − 5 × 58 € = **285 €**.
_Geldbeträge werden als ganze Cent (Integer) gespeichert._

## Wertelisten und Statusautomaten

Statusübergänge gibt es **nur** über die Automaten in `packages/domain`. Ein ungültiger Übergang liefert HTTP 409.
Spalte „Wer“ = Rolle, die den Übergang auslösen darf (Grundregel: Kund:innen ändern den Status von Buchung, Zahlung
und Fall nie direkt, sie lösen nur etwas aus).

### Reisestatus (= Meilensteine im BPMN)

```mermaid
stateDiagram-v2
  [*] --> InPlanung : Reise anlegen (Organisator/in)
  InPlanung --> ReiseplanSteht : Gateway „Sind alle zufrieden?“ = Ja
  ReiseplanSteht --> ReiseGebucht : Zahlung abgewickelt bzw. Freigabe + Buchungen bestätigt
  ReiseGebucht --> AlleSitzenImZug : Abfahrt (Plattform)
  AlleSitzenImZug --> [*]
```

| Code         | Anzeige            | Wer setzt                          |
| ------------ | ------------------ | ---------------------------------- |
| `PLANNING`   | In Planung         | Organisator/in (Anlage)            |
| `PLAN_FIXED` | Reiseplan steht    | Plattform (aus der Prozess-Engine) |
| `BOOKED`     | Reise gebucht      | Plattform                          |
| `ALL_ABOARD` | Alle sitzen im Zug | Plattform                          |

### Buchungsstatus

| Von                   | Nach           | Wer                                | Bedingung                                                 |
| --------------------- | -------------- | ---------------------------------- | --------------------------------------------------------- |
| –                     | Reserviert     | Plattform                          | Service-Aufgabe 6/7, Partner hat reserviert               |
| Reserviert            | Bestätigt      | Plattform                          | alle Anteile bezahlt **oder** Vier-Augen-Freigabe erteilt |
| Reserviert            | Fehlgeschlagen | Plattform                          | Partner lehnt ab / Reservierung abgelaufen                |
| Fehlgeschlagen        | Bestätigt      | Buchungsmanagement                 | nach Klärung mit dem Partner (A14)                        |
| Reserviert, Bestätigt | Storniert      | Organisator/in, Buchungsmanagement | nur **vor der Abreise**                                   |

### Zahlungsstatus

| Von       | Nach      | Wer                       | Bedingung                                                   |
| --------- | --------- | ------------------------- | ----------------------------------------------------------- |
| –         | Offen     | Plattform                 | Zahlungslinks werden versendet (Aufruf „Zahlung abwickeln“) |
| Offen     | Bezahlt   | Plattform                 | Webhook des Zahlungsdienstleisters „erfolgreich“            |
| Offen     | Abgelehnt | Plattform                 | Webhook „abgelehnt“                                         |
| Abgelehnt | Offen     | Buchungsmanagement, Agent | neuer Zahlungslink und/oder andere Zahlart (A4)             |

Zahlart: Karte · PayPal · Überweisung (A1).

### Fallstatus

| Von                                        | Nach               | Wer                                                                       |
| ------------------------------------------ | ------------------ | ------------------------------------------------------------------------- |
| –                                          | Offen              | Plattform (z. B. Problem gemeldet, Zahlungsfrist) oder Buchungsmanagement |
| Offen                                      | Wird wiederholt    | Plattform (automatische Wiederholung)                                     |
| Wird wiederholt                            | Offen              | Plattform (Wiederholung aufgegeben, A15)                                  |
| Offen, Wird wiederholt                     | Wartet auf Partner | Buchungsmanagement                                                        |
| Offen, Wird wiederholt, Wartet auf Partner | Erledigt           | Buchungsmanagement                                                        |

### Weitere Wertelisten

- **Leistungsart:** Unterkunft (`ACCOMMODATION`), Bahn (`TRAIN`)
- **Sprache:** de, en (A2)
- **Rolle (Teilnahme):** Organisator/in (`ORGANIZER`), Mitreisende/r (`TRAVELER`)

## Neue Klassen für die App

Diese Klassen stehen nicht im Übungsmodell; sie entstehen aus den Abnahmekriterien.

| Klasse (Code)                          | Zweck                                                                                                                    | Attribute                                                                                                                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Freigabe** (`Approval`)              | Vier-Augen-Antrag „Buchung trotz offener Zahlung freigeben“                                                              | Reise, beantragt von, beantragt am, Begründung, entschieden von, entschieden am, Status (_Beantragt → Erteilt \| Abgelehnt_). Regel: entschieden von ≠ beantragt von, Rolle `BOOKING_LEAD`. |
| **AuditLog** (`AuditLogEntry`)         | Nachvollziehbarkeit jeder schreibenden Aktion                                                                            | wer (Benutzer/Agent), Rolle, was (Kommando), betroffene Entität, wann, vorher, nachher, Idempotenz-Schlüssel. Nur anhängen, nie ändern. Keine Zahlungsdetails, keine Klartext-E-Mails.      |
| **Nachricht** (`OutboxMessage`)        | Outbox für Service- und Sendeaufgaben (Partner-Aufrufe, Benachrichtigungen, „Reise gebucht“ an die Provisionsabrechnung) | Empfänger/System, Typ, Inhalt, Sprache, Status (_Wartend → Gesendet \| Fehlgeschlagen_), Versuche, nächster Versuch, Idempotenz-Schlüssel                                                   |
| **Benutzerkonto** (`UserAccount`)      | Persona-Login                                                                                                            | Login-Name, globale Rolle (`BOOKING_STAFF`, `BOOKING_LEAD`, `PLATFORM_AGENT`) oder Verweis auf _Reisende_. Kund:innen-Rollen kommen aus der Teilnahme.                                      |
| **Prozessinstanz** (`ProcessInstance`) | gespeicherter Zustand der BPMN-Engine je Reise + Schrittverlauf für das Dashboard                                        | Reise, Engine-Zustand (JSON), aktiver Schritt, Schritt betreten am                                                                                                                          |

## Startformular „Reise anlegen“

| Feld                                 | Pflicht                | Validierung                                       | Ziel im Modell                             |
| ------------------------------------ | ---------------------- | ------------------------------------------------- | ------------------------------------------ |
| Reisename                            | ja                     | 3–80 Zeichen                                      | Reise · Titel                              |
| Ziel                                 | ja                     | 2–80 Zeichen                                      | Reise · Ziel                               |
| Zeitraum-Vorschläge                  | ja, ≥ 1                | Von < Bis, Von in der Zukunft, max. 14 Nächte     | Terminvorschlag · Von, Bis                 |
| Abstimmung endet                     | ja                     | in der Zukunft, vor dem frühesten Von             | Reise · Abstimmung endet                   |
| Budget pro Person                    | ja                     | > 0 €, ≤ 5.000 €                                  | Reise · Budget pro Person                  |
| Teilnehmende (Name, E-Mail, Sprache) | ja, ≥ 1 weitere Person | gültige E-Mail, eindeutig je Reise, Sprache de/en | Reisende + Teilnahme (Rolle Mitreisende/r) |
| Organisator/in                       | automatisch            | angemeldete Person                                | Teilnahme (Rolle Organisator/in)           |
