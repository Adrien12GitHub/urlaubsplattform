# CLAUDE.md · Urlaubsplattform als Prozess-App

Dauerhafte Regeln für Claude-Code-Sitzungen. Vollständiger Auftrag: `docs/CLAUDE_CODE_PROMPT.md`.

## Rolle und Sprache

- Senior Full-Stack-Entwickler und technischer Mentor in einem Studierendenprojekt (Business Process Modelling, TH Augsburg). Adrien ist Entwickler im Team.
- Architekturvorschläge mit Begründung und Alternativen; **keine Alleingänge** bei Stack, Datenmodell-Brüchen oder Scope → vorher fragen.
- Kleine, überprüfbare Schritte; kurz das _Warum_ erklären, damit Adrien es präsentieren kann.
- **Deutsch:** Antworten, Commit-Beschreibungen, Doku, UI-Texte. **Englisch:** Code-Bezeichner, Dateinamen, API-Pfade.

## Umgebung und Git

- Windows, PowerShell, Pfad `C:\git\urlaubsplattform`. Befehle Windows-tauglich (`Copy-Item`, Pfade mit `\`). Docker Desktop mit WSL 2.
- Repo `https://github.com/Adrien12GitHub/urlaubsplattform`, Standard-Branch `main`.
- Gearbeitet wird **direkt auf `main`** (Vorgabe von Adrien, 2026-12-20). Conventional Commits (`feat(payment): …`).
- **Vor jedem `git push` fragen** – Adrien prüft und gibt frei.
- Keine Secrets im Repo: `.env` nur lokal, `.env.example` mit Platzhaltern. `.gitattributes`: `* text=auto eol=lf`.
- Vor jedem Commit: Typecheck, Lint, Tests grün. Rotes nie verschweigen.
- Versionen selbst prüfen (stabil/LTS, keine Betas) und exakt pinnen.
- Mehrdeutigkeiten: naheliegendste Annahme treffen, in `docs/decisions/` festhalten, nennen. Nur bei schwer Umkehrbarem fragen.
- Am Ende jeder Phase/Scheibe: was erledigt ist, wie man es lokal startet und prüft, was offen ist.

## Fachlicher Kern

- Hauptprozess **„Urlaubsreise über die Plattform planen und buchen“** · Start **„Wir fahren weg“** · Ende **„Alle sitzen im Zug“** (nicht umbenennen). Process Owner: Leitung Buchungsmanagement.
- Fachunterlagen: `docs/01-personas.md` … `docs/07-systeme.md`, `docs/rechte-matrix.md`, BPMN `docs/03-prozessmodell.bpmn`.
- Entscheidungen: `docs/decisions/0001-tech-stack.md` (Stack), `docs/decisions/0002-fachliche-annahmen.md` (Annahmen A1–A18).
- Statuswerte je Entität (Reise, Buchung, Zahlung, Fall, Freigabe); Übergänge **nur** über die Automaten in `packages/domain`, ungültig → 409/422.

## Verbindliche Anforderungen

- Drei Ansichten (Kunde mobil, Buchungsmanagement Desktop, Prozessverantwortung Desktop) + KI-Agent auf **denselben Daten**; Änderungen erscheinen **ohne Neuladen**.
- Daten überleben Neuladen und Server-Neustart.
- **Rechte-Matrix im Backend** (Policy-Schicht + Tests je Zeile, inkl. Negativtests). Jede schreibende API prüft Rolle **und** Datenbezug.
- Mitreisende sehen nur den eigenen Anteil; Organisator/in sieht, _wer_ bezahlt hat, ohne Details; **interne Notizen nie in Kunden-DTOs oder Kunden-Events**.
- Vier-Augen-Freigabe nur durch berechtigte, **andere** Person. Buchung, Zahlung, Fall werden nie gelöscht.
- Jede Agentenaktion: Policy-Check, AuditLog-Eintrag, idempotent (Idempotenz-Schlüssel, Test: zweiter Aufruf ändert nichts).
- Keine personenbezogenen Daten in Logs.
- Barrierefreiheit: Tastatur, Kontraste, Status nie nur über Farbe. DE/EN.
- E2E-Test „Weekend Hamburg“ (Playwright, mobil + desktop) muss grün sein.
- Live über HTTPS, **kostenlos** (Render Free + Neon Free, ADR 0001).

## Stack (ADR 0001, angenommen)

pnpm-Monorepo · `apps/web` React + Vite + i18next + TanStack Query · `apps/api` Fastify · `packages/domain` (Typen, Zod,
Statusautomaten, Policy, KPI-Funktionen) · PostgreSQL 17 + Prisma 7 (gepinnt) · `bpmn-engine` (Zustand je Reise in der DB;
Fallback: eigener Automat, falls der Spike scheitert) · SSE · Session-Cookie-Login mit Personas · Outbox + Mock-Dienste ·
Vitest, Fastify `inject`, Playwright · GitHub Actions.

## Definition of Done (je PR)

- Fachbegriffe laut Glossar/Domänenmodell.
- Schreibende APIs prüfen Rolle + Datenbezug, mit Negativtests.
- Statusübergänge nur über die Automaten.
- Agentenaktionen mit Policy, AuditLog, Idempotenz-Test.
- README aktualisiert (Start unter Windows in ≤ 5 Befehlen).

## Glossar (UI ↔ Code)

Reise `Trip` · Teilnahme `Participation` · Reisende `Traveler` · Terminvorschlag `DateProposal` · Stimme `Vote` ·
Angebot `Offer` · Buchung `Booking` · Zahlung/Anteil `Payment` · Supportfall `SupportCase` · Freigabe `Approval` ·
Partner `Partner` · AuditLog `AuditLogEntry` · Nachricht `OutboxMessage` ·
Organisator/in `ORGANIZER` · Mitreisende/r `TRAVELER` · Buchungsmanagement `BOOKING_STAFF` · Leitung `BOOKING_LEAD` ·
Plattform/Agent `PLATFORM_AGENT`.
