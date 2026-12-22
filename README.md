# Urlaubsplattform · Prozess-App

Web-App zum Prozess **„Urlaubsreise über die Plattform planen und buchen“** – von „Wir fahren weg“ bis
„Alle sitzen im Zug“. Studierendenprojekt im Fach Business Process Modelling, TH Augsburg.

**Live ansehen:** https://urlaubsplattform.onrender.com – „Demo starten“ führt in rund vier Minuten durch den ganzen Fall.
Nach einer Pause dauert der erste Aufruf etwa eine Minute. Bitte keine echten Daten eingeben.

## Lokal starten (Windows, PowerShell)

Voraussetzungen: Node.js 24, pnpm (`npm install -g pnpm`), Docker Desktop mit WSL 2.

```powershell
pnpm install
```

```powershell
Copy-Item .env.example .env
```

```powershell
pnpm db:setup
```

```powershell
pnpm dev
```

Danach:

| Was                           | Adresse                          |
| ----------------------------- | -------------------------------- |
| App (Vite-Entwicklungsserver) | http://localhost:5173            |
| API / Health-Check            | http://localhost:3000/api/health |
| Mailpit (Test-Postfach)       | http://localhost:8025            |

Anmeldung über die **Persona-Auswahl** (Demo, kein Passwort): Lena, Sofía (Englisch), Jonas, Mia, Paul, Mara, Tobias, Katrin.
Der Seed legt die Reise **„Weekend Hamburg“** an (Lena organisiert, Abstimmung läuft noch; Paul hat nicht abgestimmt)
sowie die Partner des Angebotskatalogs. Achtung: Ein erneuter Seed setzt jede Reise „Weekend Hamburg“ von Lena zurück.

Partner (Unterkunft, Bahn) sind simuliert. Fehler lassen sich über `MOCK_PARTNER_FAULTS` in der `.env` einschalten,
z. B. `MOCK_PARTNER_FAULTS=rail:unavailable` (Bahn nicht erreichbar → Wiederholung) oder `accommodation:reject`.

Auch der **Zahlungsdienst** ist simuliert: Nach der Angebotswahl bekommt jede Person eine E-Mail mit ihrem Zahlungslink
(lokal in Mailpit, ohne `SMTP_URL` nur im Postausgang der Datenbank). Die Zahlseite `/pay/…` bietet Karte, PayPal und
Überweisung; die Testkarte `4000 0000 0000 0002` wird abgelehnt, **Sofías Karte immer** (Szenario „Zahlungsfehler“).
Das Ergebnis kommt als signierter Webhook zurück. `MOCK_PAYMENT_FAULTS=webhook:duplicate` schickt ihn doppelt,
`webhook:delay=10` zehn Sekunden später (die App zeigt dann „Zahlung wird geprüft“).

**Supportfälle (Aufgabe 10):** „Problem melden“ (Kundenansicht) oder die abgelaufene 48-Stunden-Frist unterbricht
„Zahlung abwickeln“. Im Backoffice sehen Mara und Tobias unter **Offene Fälle** (Maske 4) Zahlungsstand, Buchungen,
Sprache, interne Notizen und Verlauf und können einen neuen Zahlungslink senden (auch „Andere Zahlart“ ohne Karte)
oder eine Freigabe beantragen. Katrin entscheidet unter **Freigaben** (Maske 5) – nie über den eigenen Antrag.
Sind alle Anteile bezahlt oder ist die Freigabe erteilt, ist die Reise gebucht und der Fall erledigt.

**Buchungs-Agent:** regelbasiert, ohne LLM; er läuft im API-Server und prüft alle 5 Sekunden. Er erinnert nach 24 Std.,
wiederholt gescheiterte Partner-Aufträge einmal, übergibt liegengebliebene Zahlungen als Fall und schlägt bei
abgelehnter Zahlung „Zahlungslink neu senden“ vor – gesendet wird erst, wenn Mara auf **Übernehmen** klickt. Die Regeln
stehen in `packages/domain/src/agent.ts`, seine Rechte in `policy/agent-policy.ts`; jede Aktion steht im AuditLog.

**Dashboard (Katrin):** Reisen und Verweildauer je Prozessschritt mit Engpass, Anteil erfolgreicher Zahlungen, Dauer
bis zur Buchungsbestätigung und offene Ausnahmen. Ein Klick auf einen Schritt führt zu den Reisen und weiter zum
Einzelfall mit BPMN-Diagramm und AuditLog. `pnpm db:seed` legt dafür Vergleichsreisen an.

**Treffpunkt und Abfahrt (Aufgaben 8 und 9):** Ist die Reise gebucht, legt Lena den Treffpunkt fest (Maske 3); jede
Person bekommt ihn per E-Mail in ihrer Sprache, auf Wunsch mit Erinnerung, und bestätigt mit „Gelesen“. Zur
Abfahrtszeit schließt die Plattform die Reise ab: „Alle sitzen im Zug“. Mit `DEMO_MODE=true` in der `.env` kann Lena die
Abfahrt simulieren, statt auf den Reisetag zu warten.

**Geführte Demo:** Mit `DEMO_MODE=true` bietet die Anmeldeseite „Demo starten“ (durch den ganzen Fall „Weekend Hamburg“,
mit Untertiteln, Stimme und Klängen; Tasten →, ←, Leertaste, M, F, Esc) und „Demo zurücksetzen“. **Zurücksetzen löscht
alle Reisen**, auch selbst angelegte – den Demo-Modus nie mit echten Daten einschalten.

**Echtzeit:** Alle Ansichten aktualisieren sich ohne Neuladen (Server-Sent Events, `/api/events`). Übertragen wird nur,
welche Reise sich geändert hat. Das BPMN-Logo im Diagramm muss laut Lizenz von `bpmn-js` sichtbar bleiben.

## Live-Betrieb

Kostenlos auf Render (App, https) und Neon (Datenbank): Schritt für Schritt in
[`docs/08-live-betrieb.md`](docs/08-live-betrieb.md).

## Prüfen

```powershell
pnpm check
```

führt Typecheck, Lint, Formatprüfung und alle Tests aus. Die API-Tests nutzen eine eigene Datenbank `urlaub_test`
(wird automatisch angelegt); Docker muss laufen.

Ende-zu-Ende-Tests (Playwright, je ein Smartphone- und ein Desktop-Profil) – einmalig den Browser installieren:

```powershell
pnpm --filter @urlaub/e2e exec playwright install chromium
```

```powershell
pnpm e2e
```

Der Lauf baut das Frontend und startet die API auf Port 3100 gegen eine eigene Datenbank `urlaub_e2e`.

## Aufbau

| Ordner            | Inhalt                                                                                                |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| `apps/api`        | Fastify-API, Prisma (PostgreSQL), Persona-Login, Prozess-Engine (bpmn-engine), Reise-API, AuditLog    |
| `apps/web`        | React + Vite, mobil-first, DE/EN                                                                      |
| `apps/e2e`        | Playwright-Tests (mobil + Desktop)                                                                    |
| `packages/domain` | Fachlogik ohne Framework: Statusautomaten, Rollen, Rechte-Policy, Abstimmung, Startformular           |
| `docs`            | Fachartefakte (Personas, Domänenmodell, BPMN, Rechte-Matrix, …) und Entscheidungen (`docs/decisions`) |

## Nützliche Befehle

| Befehl                        | Zweck                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------ |
| `pnpm db:up` / `pnpm db:down` | Postgres und Mailpit starten/stoppen                                           |
| `pnpm db:migrate`             | neue Migration aus `apps/api/prisma/schema.prisma` erzeugen                    |
| `pnpm db:seed`                | Personas, Partner und Reise „Weekend Hamburg“ einspielen (mehrfach ausführbar) |
| `pnpm build`                  | Frontend bauen; `pnpm start` liefert es dann über die API aus (wie live)       |
