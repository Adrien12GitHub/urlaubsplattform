# ADR 0001 · Tech-Stack der Urlaubsplattform-Prozess-App

## 1 · Kontext

Wir bauen eine Web-App für den Prozess „Urlaubsreise über die Plattform planen und buchen“
(Start: „Wir fahren weg“, Ende: „Alle sitzen im Zug“). Verbindliche Anforderungen, die den Stack prägen:

1. **Drei Ansichten + KI-Agent auf denselben Daten**, Änderungen erscheinen ohne Neuladen (Echtzeit).
2. **Rechte-Matrix im Backend** inkl. Datenbezug (eigene Reise, eigener Anteil), interne Notizen nie in Kunden-DTOs.
3. **Eigene Statusautomaten je Entität**, Vier-Augen-Freigabe, Agentenaktionen mit Policy-Check, AuditLog und Idempotenz.
4. **BPMN-Modell nachvollziehbar in der App** (User / Service / Send Tasks sichtbar).
5. **Simulierte Fremdsysteme** (Unterkunft, Bahn, Zahlung mit Webhook, Benachrichtigung) mit Fehlerinjektion.
6. **DE/EN**, mobil-first (Kundenansicht), Desktop (intern), Barrierefreiheit.
7. **Automatisierter E2E-Test „Weekend Hamburg“.**
8. **Live über HTTPS, kostenlos** – der Professor bekommt nur einen Link.

### Lokale Umgebung (geprüft am 2026-12-20)

| Werkzeug | Gefunden                                            | Bewertung                                                                       |
| -------- | --------------------------------------------------- | ------------------------------------------------------------------------------- |
| Node.js  | v24.16.0                                            | LTS-Linie (seit 2026-10 Maintenance-LTS, unterstützt bis 2028-04) – ausreichend |
| Git      | 2.45.1                                              | ok                                                                              |
| Docker   | 29.1.2                                              | ok (Docker Desktop, WSL 2)                                                      |
| pnpm     | 12.30.1 (nachinstalliert per `npm install -g pnpm`) | ok                                                                              |
| Java     | 21.0.5 LTS                                          | nur für Option C relevant                                                       |

## 2 · Optionen

### Option A – TypeScript-Monorepo + BPMN-Engine im Node-Prozess (Ausgangsvorschlag)

- pnpm Workspaces: `apps/web` (React + Vite, i18next), `apps/api` (Fastify), `packages/domain`
  (Typen, Zod-Schemas, Statusautomaten, Rechte-Policy).
- PostgreSQL + Prisma ORM 7.x (Migrationen, Seed).
- **`bpmn-engine`** (paed01) führt unser BPMN-XML aus. Pro Reise wird der Engine-Zustand
  (`getState()`) als JSON in der DB gespeichert; jede Interaktion = laden → `recover()` → `resume()`
  → Task signalisieren → Zustand speichern, in einer DB-Transaktion.
- Echtzeit über Server-Sent Events; Outbox-Tabelle für Service/Send Tasks; Mock-Dienste als Fastify-Plugins.
- Tests: Vitest, Fastify `inject`, Playwright.

### Option B – TypeScript-Monorepo + expliziter Prozessautomat (ohne BPMN-Engine)

- Wie A, aber der Prozessablauf ist ein **eigener Zustandsautomat** in `packages/domain`.
  Das BPMN-XML dient als Dokumentation; die App zeigt es mit `bpmn-js` an und markiert den aktiven Schritt
  über eine feste Zuordnung Task-ID ↔ Automatenzustand.
- Kein Engine-Zustand, der neben den Entitätsstatus synchron gehalten werden muss.

### Option C – Java/Spring Boot + Operaton (eingebettete BPMN-Engine) + React

- Spring Boot 3 / Java 21, **Operaton** (Open-Source-Fork von Camunda 7) eingebettet, JPA, PostgreSQL.
- Echte, industrieübliche BPMN-Ausführung inkl. User Tasks, Timer, Fehlerereignisse, Cockpit.
- React-Frontend separat (oder Thymeleaf – dann aber schwächere mobile/Echtzeit-UX).
- Camunda 8 wurde verworfen: Self-Managed braucht Zeebe + Elasticsearch + Identity (mehrere GB RAM),
  das Kostenlose SaaS-Angebot ist nur befristet nutzbar → widerspricht „live und kostenlos“.

## 3 · Bewertung

Skala 1 (schlecht) – 5 (sehr gut).

| Kriterium                   | A: TS + bpmn-engine                         | B: TS + Automat        | C: Spring + Operaton                                 |
| --------------------------- | ------------------------------------------- | ---------------------- | ---------------------------------------------------- |
| Abdeckung der Anforderungen | 5                                           | 5                      | 4 (zwei Sprachen, Echtzeit/i18n im Frontend separat) |
| Echte BPMN-Ausführung       | 4 (führt XML aus; Persistenz selbst gebaut) | 2 (nur Visualisierung) | 5                                                    |
| Lernkurve Studierende       | 4                                           | 5                      | 3 (Engine-Konzepte + 2 Stacks)                       |
| Windows-Tauglichkeit        | 5                                           | 5                      | 5                                                    |
| Testbarkeit                 | 4 (Engine-Zustand in Tests nachstellen)     | 5                      | 4 (Spring-Kontext, langsamer)                        |
| Aufwand bis zur Demo        | 3                                           | 4                      | 2                                                    |
| Kostenlos live betreibbar   | 5 (ein Node-Dienst, wenig RAM)              | 5                      | 2 (Spring + Engine ≈ 512 MB+, Free-Tiers zu knapp)   |
| **Summe**                   | **30**                                      | **31**                 | **25**                                               |

B gewinnt knapp in der Summe, verfehlt aber das inhaltlich wichtigste Kriterium (echte BPMN-Ausführung),
das im Fach Business Process Modelling zentral für die Bewertung ist.

## 4 · Entscheidung

**Option A** – angenommen am 2026-12-20 durch Adrien – mit einem eingebauten Sicherheitsnetz:

1. **Rollenverteilung klar trennen:** Die **Entitätsstatus** (Reise, Buchung, Zahlung, Fall) gehören allein den
   Automaten in `packages/domain` – sie sind die fachliche Wahrheit, gegen die Policy und Tests prüfen.
   Die **BPMN-Engine** entscheidet nur, _welcher Prozessschritt_ aktiv ist, und löst Service/Send Tasks aus
   (über die Outbox). Sie schreibt Status nie direkt, sondern ruft dieselben Domain-Kommandos auf wie Menschen.
2. **Spike in Scheibe 1 (Gerüst), max. 1 Tag:** Happy Path + Fehlerereignis „Zahlung abwickeln“ mit `bpmn-engine`,
   Zustand in Postgres, Server-Neustart dazwischen. **Fällt der Spike durch, wechseln wir auf Option B** –
   der Wechsel ist billig, weil Domain, Policy, API und UI unverändert bleiben.

### Konkrete Bausteine

| Bereich      | Wahl                                                              | Begründung                                                                                                                                                                         |
| ------------ | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Laufzeit     | Node.js 24 LTS (bereits installiert)                              | LTS, Support bis 2028-04; Node 26 (Active LTS) wäre ebenfalls möglich                                                                                                              |
| Paketmanager | pnpm (Workspaces)                                                 | schnelle, strikte Monorepo-Verwaltung                                                                                                                                              |
| API          | **Fastify** (statt NestJS)                                        | wenig Boilerplate, `inject()` für API-Tests ohne Port, Plugins passen zu Mock-Diensten; NestJS-DI/Decorators wären für ein Studierendenteam unnötiger Lernaufwand                  |
| Validierung  | Zod (geteilt zwischen web und api)                                | ein Schema für Formulare und API                                                                                                                                                   |
| ORM          | **Prisma 7.x, Version fest gepinnt** (statt Drizzle)              | deklaratives Schema + Migrationen + Studio sind gut erklärbar; Prisma 8 ist noch RC, `latest` auf npm zeigte zeitweise auf den RC → exakt pinnen. Drizzle ist noch 0.x (1.0 im RC) |
| DB           | PostgreSQL 17 (lokal Docker, live Neon Free)                      |                                                                                                                                                                                    |
| Prozess      | `bpmn-engine` 26.0.6 + `bpmn-js` (Anzeige)                        | siehe oben; Ergebnis des Spikes in ADR 0003                                                                                                                                        |
| Echtzeit     | **Server-Sent Events**                                            | Server→Client reicht (Aktionen laufen über REST), funktioniert über normales HTTPS/Proxies, einfacher als WebSocket                                                                |
| Auth         | Persona-Login, Session-Cookie (httpOnly, SameSite=Lax)            | keine Registrierung nötig; Cookie statt JWT im localStorage (XSS-sicherer, SSE-kompatibel)                                                                                         |
| Frontend     | React + Vite, React Router, TanStack Query, i18next               | Query-Cache wird per SSE-Event invalidiert                                                                                                                                         |
| Simulationen | eigene Mock-Dienste im API-Prozess, Fehler per Konfiguration/Seed |                                                                                                                                                                                    |
| Mail         | lokal Mailpit (Docker), live: Log + „Postausgang“-Ansicht         | keine Kosten, kein Spam-Risiko                                                                                                                                                     |
| Tests        | Vitest, Fastify `inject`, Playwright (Mobil + Desktop)            |                                                                                                                                                                                    |
| CI           | GitHub Actions (öffentliches Repo → kostenlos)                    |                                                                                                                                                                                    |

### Live-Betrieb (kostenlos, HTTPS)

- **Render Free Web Service:** ein Node-Dienst liefert API **und** das gebaute Frontend aus (eine Domain, kein CORS),
  automatisches TLS-Zertifikat auf `*.onrender.com`.
- **Neon Free PostgreSQL:** läuft nicht nach 90 Tagen ab (anders als Render-Postgres-Free).
- Einschränkung: Render Free legt den Dienst nach ca. 15 Min. Inaktivität schlafen; der erste Aufruf dauert ca. 1 Min.
  → vor Präsentation/Abgabe einmal aufrufen; im README dokumentieren.

Umsetzung (2026-12-22, `render.yaml`): Migration und Erstbefüllung laufen im Build, weil Render den eigenen Schritt vor
dem Veröffentlichen nur in bezahlten Tarifen anbietet. Folge: Migrationen müssen zur noch laufenden alten Version passen.
Veröffentlicht wird erst nach grüner CI. Anleitung: `docs/08-live-betrieb.md`.

### Umsetzung im Gerüst (Scheibe 1, 2026-12-20)

Beim Gerüst gegen npm geprüft; Abweichungen vom Plan oben:

| Punkt          | Umsetzung                                                                                                         | Grund                                                                                   |
| -------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| TypeScript     | **6.0.3** statt 7                                                                                                 | `typescript-eslint` 8.76 unterstützt TypeScript < 6.1; ohne Lint keine Qualitätsprüfung |
| `bpmn-engine`  | **26.0.6** statt 25.x                                                                                             | aktuelle stabile Version; Peer-Pakete (`bpmn-elements`, `bpmn-moddle` …) exakt gepinnt  |
| Ausführung     | `tsx` auch im Live-Betrieb, kein Build-Schritt für die API                                                        | weniger bewegliche Teile; das Domain-Paket wird als TypeScript-Quelle eingebunden       |
| Session        | zustandsloses, signiertes Cookie (`<accountId>.<Zeitstempel>`), 12 Std., Konto wird je Anfrage aus der DB gelesen | keine Session-Tabelle nötig; Abmelden/Sperren wirkt trotzdem sofort                     |
| Prozess-Engine | zustandslos je Anfrage: wiederherstellen → ein Ereignis → speichern (optimistische Sperre), Timer-Job für Fristen | übersteht Neustarts und das Einschlafen des Free-Servers (ADR 0003)                     |
| Logs           | Request-Logs nur mit Methode und Pfad (keine IP, keine Query-Parameter)                                           | keine personenbezogenen Daten in Logs                                                   |

## 5 · Konsequenzen

**Positiv**

- Eine Sprache (TypeScript) von DB bis UI; Domain-Regeln und Policy sind _einmal_ geschrieben und überall genutzt.
- BPMN-Modell wird tatsächlich ausgeführt und ist in der App sichtbar.
- Betrieb ohne Kosten möglich.

**Negativ / Risiken**

- Persistenz und Wiederaufnahme der Engine bauen wir selbst (Spike + Fallback B).
- `bpmn-engine` ist ein Ein-Personen-Open-Source-Projekt; Version wird gepinnt.
- Kaltstart von ca. 1 Min. im Live-Betrieb.
- Versionen in dieser ADR stammen aus Recherche vom 2026-12-20 und werden beim Gerüst gegen npm geprüft und exakt gepinnt.
