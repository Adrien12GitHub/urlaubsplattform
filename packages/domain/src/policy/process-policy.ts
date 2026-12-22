import type { GlobalRole } from '../roles.ts';
import type { Decision } from './trip-policy.ts';

/**
 * Dashboard: nur die Prozessverantwortung (Leitung, docs/06-dashboard.md).
 * Einzelfall (BPMN, Schrittverlauf, AuditLog): alle Backoffice-Rollen – auch Reisen ohne Fall. Kund:innen nie.
 */
export type ProcessAction = 'dashboard.read' | 'process.read';

export function decideProcess(action: ProcessAction, actor: { globalRole: GlobalRole | null }): Decision {
  const allowed =
    action === 'dashboard.read' ? actor.globalRole === 'BOOKING_LEAD' : actor.globalRole !== null;
  return allowed ? { allowed: true } : { allowed: false, reason: 'FORBIDDEN' };
}
