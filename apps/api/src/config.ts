import { z } from 'zod';

const MIN_PRODUCTION_SECRET_LENGTH = 32;

const ConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL fehlt'),
    /** Direkte Verbindung für Echtzeit (LISTEN), nur nötig, wenn DATABASE_URL über einen Pooler läuft (Neon) */
    DATABASE_DIRECT_URL: z.string().optional(),
    SESSION_SECRET: z.string().min(16, 'SESSION_SECRET muss mindestens 16 Zeichen haben'),
    /** Verzeichnis mit dem gebauten Frontend; live liefert die API es mit aus. */
    WEB_DIST_DIR: z.string().optional(),
    /** Fehlerinjektion der simulierten Partner, z. B. "rail:unavailable,soldOut:Hotel Hafenblick" */
    MOCK_PARTNER_FAULTS: z.string().optional(),
    /** Öffentliche Adresse der Oberfläche – für Links in E-Mails und die Rückkehr vom Zahlungsdienst */
    PUBLIC_URL: z.url().default('http://localhost:5173'),
    /** Versand von E-Mails; fehlt es, bleiben Nachrichten nur im Postausgang (Outbox) */
    SMTP_URL: z.string().optional(),
    /** Geteiltes Geheimnis für den Zahlungs-Webhook (HMAC-SHA256). Lokal optional, live Pflicht. */
    PAYMENT_WEBHOOK_SECRET: z
      .string()
      .min(16, 'PAYMENT_WEBHOOK_SECRET muss mindestens 16 Zeichen haben')
      .optional(),
    /** Schaltet Demo-Hilfen frei: geführte Tour, Zurücksetzen (löscht alle Reisen!), „Abfahrt simulieren“ */
    DEMO_MODE: z.stringbool().default(false),
    /** Fehlerinjektion des simulierten Zahlungsdienstes, z. B. "webhook:duplicate,webhook:delay=5" */
    MOCK_PAYMENT_FAULTS: z.string().optional(),
  })
  .refine((c) => c.NODE_ENV !== 'production' || c.SESSION_SECRET.length >= MIN_PRODUCTION_SECRET_LENGTH, {
    message: `SESSION_SECRET muss live mindestens ${MIN_PRODUCTION_SECRET_LENGTH} Zeichen haben`,
    path: ['SESSION_SECRET'],
  })
  .refine(
    (c) =>
      c.NODE_ENV !== 'production' || (c.PAYMENT_WEBHOOK_SECRET?.length ?? 0) >= MIN_PRODUCTION_SECRET_LENGTH,
    {
      message: `PAYMENT_WEBHOOK_SECRET muss live mindestens ${MIN_PRODUCTION_SECRET_LENGTH} Zeichen haben`,
      path: ['PAYMENT_WEBHOOK_SECRET'],
    },
  );

export type AppConfig = z.infer<typeof ConfigSchema>;

/** Liest die Konfiguration aus Umgebungsvariablen und bricht mit klarer Meldung ab, wenn etwas fehlt. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // Render nennt seine öffentliche Adresse selbst; eine eigene PUBLIC_URL geht vor.
  const publicUrl = env['PUBLIC_URL'] ?? env['RENDER_EXTERNAL_URL'];
  const result = ConfigSchema.safeParse({ ...env, ...(publicUrl && { PUBLIC_URL: publicUrl }) });
  if (!result.success) {
    const problems = result.error.issues.map((i) => `- ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Ungültige Konfiguration:\n${problems}`);
  }
  return result.data;
}
