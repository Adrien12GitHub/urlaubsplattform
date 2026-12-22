# Live-Betrieb (kostenlos, https)

Ein Dienst bei **Render** liefert API und Oberfläche unter einer Adresse aus, die Datenbank liegt bei **Neon**. Was
Render bauen und starten soll, steht in [`render.yaml`](../render.yaml). Geheimnisse stehen dort nicht.

## Einmalig einrichten

### 1 · Datenbank bei Neon

1. Auf https://neon.com ein Konto anlegen (Free).
2. Projekt anlegen: Name `urlaubsplattform`, Postgres **17**, Region **AWS Europe Central 1 (Frankfurt)**.
3. **Connect** öffnen und **Connection pooling ausschalten**. Im Servernamen darf kein `-pooler` stehen: Migrationen
   und die Echtzeit-Meldungen brauchen die direkte Verbindung.
4. Die Verbindungsadresse (`postgresql://…`) kopieren. Sie enthält das Passwort: nicht ins Repo, nicht in Chats.

### 2 · App bei Render

1. Auf https://render.com ein Konto anlegen und GitHub verbinden, Zugriff nur auf das Repository `urlaubsplattform`.
2. **New → Blueprint**, das Repository wählen. Render liest `render.yaml` und zeigt einen Dienst im Tarif **Free**.
   Steht dort etwas anderes, abbrechen.
3. Bei `DATABASE_URL` die Adresse von Neon einfügen. `SESSION_SECRET` und `PAYMENT_WEBHOOK_SECRET` erzeugt Render.
4. Bestätigen und den Build abwarten. Er legt die Tabellen an und füllt die leere Datenbank mit den Beispielreisen.
5. Die Adresse `https://….onrender.com` steht oben auf der Seite des Dienstes.

### 3 · Prüfen

- `https://<adresse>/api/health` antwortet mit `{"status":"ok","db":"ok"}`.
- Auf der Anmeldeseite „Demo starten“ und einmal ganz ansehen.

## Im Betrieb

- **Vor einer Vorführung** den Link kurz vorher öffnen: Nach 15 Minuten ohne Besuch schläft der Dienst ein, der nächste
  Aufruf dauert etwa eine Minute. Dabei geht nichts verloren.
- **Neue Version:** Nach einem Push auf `main` veröffentlicht Render von selbst, sobald die Prüfungen auf GitHub grün
  sind. Migrationen laufen im Build; vorhandene Reisen bleiben.
- **Ausgangszustand:** „Demo zurücksetzen“ auf der Anmeldeseite. Das kann **jede Person mit dem Link** und es löscht alle
  Reisen. Ohne diese Möglichkeit: in Render `DEMO_MODE` auf `false` setzen, dann fehlt auch die geführte Demo.
- **Keine echten Daten eingeben:** Die Anmeldung hat kein Passwort, jede Person mit dem Link kann jede Persona wählen.
- **E-Mails** werden live nicht verschickt, sie stehen nur als Aufträge in der Datenbank.

## Grenzen der kostenlosen Tarife (Stand 2026-12-22)

| Dienst | Grenze                                        | Bedeutung                                                                                                       |
| ------ | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Render | 750 Stunden im Monat, Schlaf nach 15 Min.     | reicht                                                                                                          |
| Neon   | 100 CU-Stunden im Monat (rund 400 Std.), 1 GB | Solange die App wach ist, ist es auch die Datenbank. Deshalb keinen Dienst nutzen, der die App dauernd aufruft. |

Quellen: [Render Free](https://render.com/docs/free), [Neon Free](https://neon.com/faqs/free-plan-limits-and-quotas).

## Wenn etwas nicht klappt

| Zeichen                                   | Ursache und Abhilfe                                                                  |
| ----------------------------------------- | ------------------------------------------------------------------------------------ |
| Build bricht bei `db:deploy` ab           | `DATABASE_URL` fehlt oder ist falsch: in Render unter **Environment** neu einfügen   |
| Ansichten aktualisieren sich nicht selbst | Adresse mit `-pooler` verwendet: die direkte Adresse eintragen                       |
| `/api/health` meldet 503                  | Datenbank nicht erreichbar: in Neon prüfen, ob das Monatskontingent aufgebraucht ist |
