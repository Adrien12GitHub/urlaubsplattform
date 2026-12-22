import { Prisma } from './generated/prisma/client.ts';

/** Verletzter Unique-Schlüssel – z. B. weil eine Aktion mit demselben Idempotenz-Schlüssel schon gelaufen ist */
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
