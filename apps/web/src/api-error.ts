export interface InputIssue {
  path: string;
  /** Übersetzungsschlüssel unter `errors.` */
  message: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly issues: InputIssue[];
  /** fachlicher Fehlercode, z. B. offerExpired (Übersetzung unter errors.) */
  readonly code: string | undefined;

  constructor(status: number, message: string, issues: InputIssue[] = [], code?: string) {
    super(message);
    this.status = status;
    this.issues = issues;
    this.code = code;
  }
}
