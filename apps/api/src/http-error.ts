import type { FastifyError, FastifyInstance } from 'fastify';
import { InvalidTransitionError } from '@urlaub/domain';
import { ZodError } from 'zod';

/** Fachlicher Fehler mit HTTP-Status; die Nachricht darf an die Oberfläche gehen. */
export class HttpError extends Error {
  readonly statusCode: number;
  /** Optionaler Fehlercode für die Oberfläche (Übersetzungsschlüssel unter `errors.`) */
  readonly code: string | undefined;

  constructor(statusCode: number, message: string, code?: string) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface InputIssue {
  path: string;
  /** Übersetzungsschlüssel (errors.<message>) */
  message: string;
}

/** Fachlich ungültige Eingabe, die erst serverseitig erkennbar ist (z. B. doppelte E-Mail) – Antwort wie bei Zod. */
export class InputError extends HttpError {
  readonly issues: InputIssue[];

  constructor(issues: InputIssue[]) {
    super(400, 'Ungültige Eingabe');
    this.name = 'InputError';
    this.issues = issues;
  }
}

/**
 * Einheitliche Fehlerantworten. Unerwartete Fehler werden geloggt, die Antwort verrät aber keine Details
 * (keine Stacktraces, keine SQL-Meldungen).
 */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: 'Ungültige Eingabe',
        issues: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    if (error instanceof InvalidTransitionError) {
      return reply.status(409).send({ error: 'Dieser Statuswechsel ist nicht erlaubt' });
    }
    if (error instanceof InputError) {
      return reply.status(400).send({ error: error.message, issues: error.issues });
    }
    if (error instanceof HttpError) {
      return reply
        .status(error.statusCode)
        .send({ error: error.message, ...(error.code && { code: error.code }) });
    }
    const statusCode = 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (statusCode < 500) {
      return reply.status(statusCode).send({ error: error.message });
    }
    request.log.error({ err: error }, 'Unerwarteter Fehler');
    return reply.status(500).send({ error: 'Interner Fehler' });
  });
}
