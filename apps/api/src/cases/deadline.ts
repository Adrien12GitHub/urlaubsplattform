import type { InTransaction } from '../process/process-runner.ts';
import { DEADLINE_BOUNDARY, openCase } from './case-records.ts';

/**
 * Timer „48 Std. ohne vollständige Zahlung“ ist gefeuert: Aufgabe 10 ist aktiv, die Plattform eröffnet den Fall –
 * in derselben Transaktion wie der Prozesszustand. Der Text nennt nur Zahlen, keine Namen.
 */
export const openCaseOnDeadline: InTransaction = async (tx, snapshot) => {
  if (!snapshot.passed.includes(DEADLINE_BOUNDARY)) return;
  const tripId = snapshot.businessKey;
  const payments = await tx.payment.findMany({ where: { tripId }, select: { status: true } });
  const paid = payments.filter((p) => p.status === 'PAID').length;
  await openCase(tx, {
    tripId,
    source: 'PAYMENT_DEADLINE',
    problem: `Zahlungsfrist (48 Std.) abgelaufen: ${paid} von ${payments.length} Anteilen bezahlt`,
    idempotencyKey: `case:deadline:${tripId}:${snapshot.version}`,
  });
};
