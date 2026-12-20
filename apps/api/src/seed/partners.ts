import type { Db } from '../db.ts';
import { PARTNERS } from '../partners/catalog.ts';

/** Partner-Stammdaten anlegen oder aktualisieren – mehrfach ausführbar. */
export async function seedPartners(db: Db): Promise<void> {
  for (const partner of PARTNERS) {
    await db.partner.upsert({ where: { name: partner.name }, update: partner, create: partner });
  }
}
