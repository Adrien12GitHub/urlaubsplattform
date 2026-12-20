# 04 · User-Flows

Klickpfad je Persona nach dem Muster **starten → Status sehen → Aufgabe erledigen**. Masken: siehe `05-masken.md`.
Alle Ansichten aktualisieren sich per Echtzeit-Ereignis (SSE), ohne Neuladen.

## Lena – Organisatorin (Smartphone, de)

```mermaid
flowchart TD
  L0[Persona-Login „Lena“] --> L1[Meine Reisen]
  L1 -->|„Neue Reise“| L2[Startformular: Name, Ziel, Zeiträume, Abstimmungsende, Budget, Teilnehmende]
  L2 -->|„Reise anlegen“| L3[Reise-Statusansicht · In Planung]
  L3 --> L4[Abstimmung M1: eigene Termine, Stand je Vorschlag]
  L4 -->|„Abstimmung schließen“ + Termin wählen| L5[Statusansicht · Reiseplan steht]
  L5 --> L6[Angebote vergleichen M2]
  L6 -->|„Budget erhöhen“| L6
  L6 -->|„Angebot wählen & buchen“| L7[Statusansicht: Buchung läuft · wer hat bezahlt]
  L7 -->|Aufgabe 8 erscheint| L8[Treffpunkt festlegen M3]
  L8 -->|„An alle senden“| L9[Statusansicht · Reise gebucht · wer hat gelesen]
  L9 -->|Abfahrt| L10[Alle sitzen im Zug]
```

Auf der **Statusansicht** sieht Lena immer: Reisestatus (Text + Symbol, nie nur Farbe), aktuellen Prozessschritt,
„Was ist jetzt zu tun – und von wem?“, Zahlungsübersicht (Name + bezahlt ja/nein, **ohne** Zahlungsdetails).

## Sofía – Mitreisende (Smartphone, en)

```mermaid
flowchart TD
  S0[Einladung per Link/Mail · EN] --> S1[Persona-Login „Sofía“ · App auf Englisch]
  S1 --> S2[Trip status · In planning]
  S2 --> S3[„When can you go?“ M1 · tick dates]
  S3 -->|„Save my dates“| S2
  S2 -->|Plan fixed + booking started| S4[„Pay your share“ · 115 €]
  S4 -->|Karte| S5{Zahlungs-Mock}
  S5 -->|abgelehnt| S6[„Payment declined“ + „Report a problem“]
  S6 -->|„Report a problem“| S7[Problem melden · Freitext · EN]
  S7 --> S8[„We're on it“ · Fall offen]
  S8 -->|neuer Zahlungslink| S4
  S5 -->|bezahlt| S9[Trip status · Booked · Ticket + meeting point]
```

Sofía sieht **nur ihren eigenen Anteil** und nur das **gewählte Angebot**; interne Notizen sieht sie nie.

## Mara – Buchungsmanagement (Desktop, de)

```mermaid
flowchart TD
  M0[Persona-Login „Mara“] --> M1[Backoffice · Offene Fälle M4]
  M1 -->|Suche/Filter: Status, Abreise, Problem| M1
  M1 -->|Fall #2041 öffnen| M2[Fallansicht: Zahlungsstand, Buchungen, Sprache, Verlauf, Agent-Vorschlag]
  M2 -->|interne Notiz| M2
  M2 -->|„Zahlungslink neu senden (EN)“| M3[Zahlung Sofía · Abgelehnt → Offen]
  M2 -->|„Andere Zahlart“| M3
  M2 -->|„Freigabe beantragen“ + Begründung| M4[Freigabe · Beantragt → wartet auf Leitung]
  M3 -->|Sofía zahlt| M5[Aufgabe 10 erledigt · Fall → Erledigt]
  M4 -->|Leitung erteilt| M5
```

## Katrin – Process Owner (Desktop, de)

```mermaid
flowchart TD
  K0[Persona-Login „Katrin“] --> K1[Dashboard: 3 KPIs + offene Ausnahmen]
  K1 -->|Engpass „Zahlung abwickeln“ anklicken| K2[Reisen in diesem Schritt]
  K2 -->|Reise öffnen| K3[Einzelfall: BPMN mit aktivem Schritt + Verlauf/Audit]
  K1 -->|Ausnahme „Freigabe beantragt“| K4[Freigabe M5: Antrag, Begründung, Zahlungsstand]
  K4 -->|„Freigeben“ / „Ablehnen“| K1
```

Katrin darf eine Freigabe **nicht** erteilen, wenn sie sie selbst beantragt hat (Server prüft; UI zeigt den Grund).

## Buchungs-Agent – Plattform (Hintergrund)

```mermaid
flowchart LR
  A0[Ereignis oder Zeitplan] --> A1{Regel trifft zu?}
  A1 -->|Zahlung 24 Std. offen| A2[Erinnerung senden]
  A1 -->|Zahlung abgelehnt| A3[Vorschlag im Fall: „Zahlungslink neu senden (EN)“]
  A1 -->|48 Std. / Reservierung läuft ab| A4[Übergabe: Fall eröffnen]
  A2 & A3 & A4 --> P[Policy-Check → Kommando mit Idempotenz-Schlüssel → AuditLog]
```

Vorschläge führt der Agent **nicht** selbst aus, wenn die Aktion Menschen vorbehalten ist; er zeigt sie im Fall an,
und ein Mensch bestätigt mit einem Klick.
