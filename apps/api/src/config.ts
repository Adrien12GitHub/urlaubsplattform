import { z } from 'zod';

const MIN_PRODUCTION_SECRET_LENGTH = 32;

const ConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL fehlt'),
    SESSION_SECRET: z.string().min(16, 'SESSION_SECRET muss mindestens 16 Zeichen haben'),
    /** Verzeichnis mit dem gebauten Frontend; live liefert die API es mit aus. */
    WEB_DIST_DIR: z.string().optional(),
    /** Fehlerinjektion der simulierten Partner, z. B. "rail:unavailable,soldOut:Hotel Hafenblick" */
    MOCK_PARTNER_FAULTS: z.string().optional(),
  })
  .refine((c) => c.NODE_ENV !== 'production' || c.SESSION_SECRET.length >= MIN_PRODUCTION_SECRET_LENGTH, {
    message: `SESSION_SECRET muss live mindestens ${MIN_PRODUCTION_SECRET_LENGTH} Zeichen haben`,
    path: ['SESSION_SECRET'],
  });

export type AppConfig = z.infer<typeof ConfigSchema>;

/** Liest die Konfiguration aus Umgebungsvariablen und bricht mit klarer Meldung ab, wenn etwas fehlt. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = ConfigSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `- ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Ungültige Konfiguration:\n${problems}`);
  }
  return result.data;
}
