# 05 · Masken (Wireframe-Beschreibung)

Grundlage: Papier-Prototypen M1–M4 (`Masken_Urlaubsreise_planen_und_buchen.pdf`). Neu für die App: Startformular,
Statusansicht und **M5 Freigabe** (schließt die Lücke aus der Rechte-Matrix, S. 3).

**Gemeinsame Regeln**

- Kundenansicht **mobil-first** (ab 360 px), interne Ansichten Desktop (ab 1280 px).
- Sprache DE/EN umschaltbar (oben rechts), Standard = Sprache der Reisenden.
- Status nie nur über Farbe: immer Text + Symbol. Kontrast ≥ 4,5 : 1. Alles per Tastatur bedienbar, sichtbarer Fokus.
- Jede Maske hat Normal-, Leer- und Fehlerzustand. Fehlermeldungen stehen am Feld und sind per `aria-describedby` verknüpft.
- Jede Maske hat **einen** Hauptknopf („Ein Knopf: Was jetzt?“).

## Startformular „Reise anlegen“ (Lena · Smartphone)

```
┌───────────────────────────────┐
│ ‹  Neue Reise             DE ▾│
├───────────────────────────────┤
│ Reisename   [Weekend Hamburg ]│
│ Ziel        [Hamburg         ]│
│ Zeiträume                      │
│  [Fr 4.12.] – [So 6.12.]   ✕   │
│  [Fr 11.12.] – [So 13.12.] ✕   │
│  + Zeitraum hinzufügen         │
│ Abstimmung endet [18.11. 18:00]│
│ Budget pro Person [120] €      │
│ Wer fährt mit?                 │
│  Sofía · sofia@… · EN      ✕   │
│  Jonas · jonas@… · DE      ✕   │
│  + Person hinzufügen           │
│                                │
│ [       Reise anlegen        ] │
└───────────────────────────────┘
```

- **Validierung:** siehe `02-domaenenmodell.md`, Startformular. Fehler am Feld, Knopf bleibt aktiv, Fokus springt zum ersten Fehler.
- **Ergebnis:** Reise _In Planung_, Prozess startet („Wir fahren weg“), Einladungen gehen per Benachrichtigung raus.

## Statusansicht „Unsere Reise“ (alle Kund:innen · Smartphone)

```
┌───────────────────────────────┐
│ ‹  Weekend Hamburg        EN ▾│
│    5 people · organised by Lena│
├───────────────────────────────┤
│ ● In Planung ─ ○ Plan steht ─ ○ Gebucht ─ ○ Im Zug │  (Text unter jedem Punkt)
│                                │
│ JETZT DRAN                     │
│ ┌───────────────────────────┐ │
│ │ 👤 Termine abstimmen       │ │
│ │ Du · bis Mi 18.11. 18:00   │ │
│ │ [ Jetzt abstimmen ]        │ │
│ └───────────────────────────┘ │
│ ZAHLUNG (nur Organisator/in)   │
│  LH ✓  SM ✗ abgelehnt  JK ✓ …  │
│ DEIN ANTEIL (alle)             │
│  115 € · Offen · [Bezahlen]    │
│ VERLAUF                        │
│  heute 10:15 Angebot gewählt…  │
└───────────────────────────────┘
```

- Zeigt die vier Meilensteine (= Reisestatus) und die **aktive Aufgabe** mit Zuständigkeit.
- Leer: Reise ohne offene Aufgabe für mich → „Gerade ist nichts zu tun. Wir melden uns.“
- Echtzeit: Änderungen erscheinen sofort; Screenreader bekommen sie über eine `aria-live="polite"`-Region.

## Geführte Demo (nur mit `DEMO_MODE`)

Start auf der Anmeldeseite. 22 Schritte in vier Kapiteln (Reise planen, Zahlungsfehler, Fall bearbeiten, Buchung
abschließen) laufen über die echten Ansichten; die Regie-Leiste am unteren Rand zeigt Untertitel, Persona und
Steuerung. Sie bleibt in der Sprache, in der die Demo gestartet wurde, auch in Sofías englischer Ansicht.

| Taste     | Wirkung                                                               |
| --------- | --------------------------------------------------------------------- |
| → / ←     | weiter (kürzt den Untertitel ab) / zurück (ansehen, nicht rückgängig) |
| Leertaste | Pause; danach geht es nur mit → weiter, gut für eigene Erklärungen    |
| M / F     | Ton an oder aus / Vollbild                                            |
| Esc       | Demo beenden, die aktuelle Ansicht bleibt offen                       |

Klappt ein Schritt nicht, hält die Demo an und bietet „Nochmal versuchen“ an. Ein Neuladen setzt sie beim selben
Schritt angehalten fort.

## Prüfung der Barrierefreiheit

Der E2E-Test prüft jede Maske mit axe (WCAG 2.2, Stufen A und AA) auf Smartphone und Desktop, Maske 3 wird dabei mit
der Tastatur bedient. Nach jedem Seitenwechsel steht der Fokus am Anfang des Inhalts, und der Seitentitel wechselt mit.
Automatische Prüfungen finden nur einen Teil der Hürden; ein Test mit einem Screenreader ersetzt das nicht.

## Aufgabenformulare

| Maske                                                                           | Persona · Gerät         | BPMN-Aufgabe      | Hauptknopf                                                                            | Leer / Fehler                                                                                                                                            |
| ------------------------------------------------------------------------------- | ----------------------- | ----------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M1 Termine abstimmen** (4 Schritte: Termine · Dauer · Ziel · Aktivitäten, A7) | Sofía · Smartphone · EN | 1–4               | „Save my dates“ / „Passt“                                                             | Leer: noch kein Vorschlag → „Suggest a weekend“. Fehler: Abstimmung beendet → nur lesen. _Offline-Speicherung aus dem Papier-Prototyp ist nicht im MVP._ |
| **M2 Angebote vergleichen**                                                     | Lena · Smartphone       | 5                 | „Angebot wählen & buchen (575 €)“                                                     | Fehler: Angebot ausgebucht bzw. Preisgarantie abgelaufen → Liste aktualisiert. Leer: nichts im Budget → „Budget auf 140 € erhöhen“                       |
| **M3 Treffpunkt festlegen**                                                     | Lena · Smartphone       | 8                 | „An alle senden“                                                                      | Fehler: Uhrzeit nach Abfahrt → Feld rot + Text, Knopf gesperrt. Hinweis: wer die Nachricht nicht gelesen hat. Nur erreichbar ab _Reise gebucht_          |
| **M4 Offene Fälle klären**                                                      | Mara/Tobias · Desktop   | 10                | je nach Fall: „Zahlungslink neu senden (EN)“, „Andere Zahlart“, „Freigabe beantragen“ | Leer: „Keine offenen Fälle“. Fehler: Partner-Schnittstelle nicht erreichbar → Banner mit automatischer Wiederholung                                      |
| **M5 Freigabe (neu)**                                                           | Katrin · Desktop        | 10 (Entscheidung) | „Freigeben“ / „Ablehnen“                                                              | Gesperrt mit Begründung, wenn Katrin selbst beantragt hat. Leer: „Keine offenen Freigaben“                                                               |

### M4 – Fallansicht (Desktop)

```
┌ Backoffice ─────────────────────────────────────────────────────────────┐
│ Übersicht | Offene Fälle (3) | Dashboard                    MK Mara Klein│
├─────────────────────────────────────────────────────────────────────────┤
│ Suche [Hamburg            ]  Status [Alle ▾]  Abreise [nächste 14 Tage ▾]│
│ FALL   REISE          PROBLEM                    ABREISE  STATUS         │
│ #2041  Hamburg (5)    Zahlung 1 von 5 abgelehnt  4. Dez   ● Offen        │
├─────────────────────────────────────────────────────────────────────────┤
│ Fall #2041 · Hamburg · 5 Personen · Abreise Fr 4. Dez · Schritt: 10       │
│ Sofía Martínez: Zahlung abgelehnt (Karte) · 4 von 5 Anteilen bezahlt     │
│ Unterkunft: Reserviert bis heute 18:00 · Bahn: Reserviert                │
│ Bevorzugte Sprache: Englisch                                             │
│ 🤖 Vorschlag des Agenten: Zahlungslink neu senden (EN)   [Übernehmen]     │
│ INTERNE NOTIZ [Kundin um 10:15 per Mail angeschrieben            ]       │
│ [Zahlungslink neu senden (EN)] [Andere Zahlart] [Freigabe beantragen]    │
│ VERLAUF (AuditLog) …                                                     │
└─────────────────────────────────────────────────────────────────────────┘
```

### Interne Ansicht „Einzelfall“ (Katrin, Mara)

BPMN-Diagramm (`bpmn-js`, nur lesen) mit hervorgehobenem aktivem Schritt, darunter der Verlauf aus dem AuditLog
(wer, was, wann, vorher → nachher). Personenbezogene Felder nur gemäß Rechte-Matrix.
