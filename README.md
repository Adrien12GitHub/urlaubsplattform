# Urlaubsplattform · Prozess-App

Web-App zum Prozess **„Urlaubsreise über die Plattform planen und buchen“** – von „Wir fahren weg“ bis
„Alle sitzen im Zug“. Studierendenprojekt im Fach Business Process Modelling, TH Augsburg.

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

## Prüfen

```powershell
pnpm check
```

führt Typecheck, Lint, Formatprüfung und alle Tests aus. Die API-Tests nutzen eine eigene Datenbank `urlaub_test`
(wird automatisch angelegt); Docker muss laufen.

## Aufbau

| Ordner            | Inhalt                                                                                                |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| `apps/api`        | Fastify-API, Prisma (PostgreSQL), Persona-Login, später Prozess-Engine und Mock-Dienste               |
| `apps/web`        | React + Vite, mobil-first, DE/EN                                                                      |
| `packages/domain` | Fachlogik ohne Framework: Statusautomaten, Rollen, später Rechte-Policy und KPIs                      |
| `docs`            | Fachartefakte (Personas, Domänenmodell, BPMN, Rechte-Matrix, …) und Entscheidungen (`docs/decisions`) |

## Nützliche Befehle

| Befehl                        | Zweck                                                                    |
| ----------------------------- | ------------------------------------------------------------------------ |
| `pnpm db:up` / `pnpm db:down` | Postgres und Mailpit starten/stoppen                                     |
| `pnpm db:migrate`             | neue Migration aus `apps/api/prisma/schema.prisma` erzeugen              |
| `pnpm db:seed`                | Personas einspielen (mehrfach ausführbar)                                |
| `pnpm build`                  | Frontend bauen; `pnpm start` liefert es dann über die API aus (wie live) |
