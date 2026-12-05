import type {
  PaymentTransaction,
  RegistrationOrder,
  RaceDistance,
  RefundReason,
} from '@prisma/client';
import type { Tx } from '../auth/auth.database.js';
import { taken, paidMail } from './transactions.js';
import { seatsOpenAt } from './seat-window.js';
export async function capturePayment(
  tx: Tx,
  o: RegistrationOrder,
  distance: Parameters<typeof seatsOpenAt>[0] &
    Pick<RaceDistance, 'id' | 'capacity'>,
  current: PaymentTransaction,
  now: Date,
  signedPaidAt: Date | null = null,
) {
  const overpaid =
    !!o.settledPaymentTransactionId ||
    [
      'PAID',
      'PARTIALLY_REFUNDED',
      'REFUNDED',
      'PAID_WAITLIST_OR_REFUND',
    ].includes(o.paymentStatus);
  const canceled =
    !!distance.timingCanceledAt ||
    distance.race.status === 'CANCELED' ||
    ['CANCELED', 'REJECTED'].includes(o.approvalStatus) ||
    o.paymentStatus === 'CANCELED';
  const stillHeld =
    o.reservationStatus === 'HELD' &&
    !!o.paymentExpiresAt &&
    o.paymentExpiresAt > now;
  const confirmed = o.reservationStatus === 'CONFIRMED';
  // VNPay reports whole seconds. A timestamp in the cutoff second must not
  // establish a historical exception if its order relative to the cutoff is ambiguous.
  const endOfPaidSecond = signedPaidAt && new Date(+signedPaidAt + 999);
  const paidDuringOriginalHold = !!(
    signedPaidAt &&
    endOfPaidSecond &&
    signedPaidAt <= now &&
    +signedPaidAt >= Math.floor(+current.transactionTime / 1000) * 1000 &&
    o.reservationStatus === 'HELD' &&
    current.holdExpiresAtSnapshot &&
    o.paymentExpiresAt &&
    +current.holdExpiresAtSnapshot === +o.paymentExpiresAt &&
    endOfPaidSecond < o.paymentExpiresAt &&
    seatsOpenAt(distance, endOfPaidSecond, true)
  );
  let reason: RefundReason | null = null;
  if (overpaid) reason = 'OVERPAYMENT';
  else if (canceled) reason = 'OTHER';
  else if (!confirmed && !seatsOpenAt(distance, now) && !paidDuringOriginalHold)
    reason = 'LATE_PAYMENT_REGISTRATION_LOCKED';
  else if (
    !confirmed &&
    !stillHeld &&
    distance.capacity !== null &&
    (await taken(tx, distance.id, now, o.id)) >= distance.capacity
  )
    reason = 'LATE_PAYMENT_NO_CAPACITY';
  const status =
    reason === 'OVERPAYMENT'
      ? 'OVERPAID_REFUND_REQUIRED'
      : reason === 'LATE_PAYMENT_REGISTRATION_LOCKED'
        ? 'PAID_AFTER_CUTOFF'
        : reason
          ? 'PAID_OVER_CAPACITY'
          : 'SUCCESS';
  await tx.paymentTransaction.update({
    where: { id: current.id },
    data: { status },
  });
  if (reason === null) {
    await tx.registrationOrder.update({
      where: { id: o.id },
      data: {
        paymentStatus: 'PAID',
        reservationStatus: 'CONFIRMED',
        settledPaymentTransactionId: current.id,
        paymentExpiresAt: null,
      },
    });
    await paidMail(tx, o.id);
  } else {
    if (!overpaid)
      await tx.registrationOrder.update({
        where: { id: o.id },
        data: {
          paymentStatus: 'PAID_WAITLIST_OR_REFUND',
          reservationStatus: 'WAITLIST',
          paymentExpiresAt: null,
        },
      });
    await tx.paymentRefund.create({
      data: {
        transactionId: current.id,
        amount: current.amount,
        currency: current.currency,
        reason,
        deduplicationKey: 'refund:' + current.id,
      },
    });
    await tx.auditLog.create({
      data: {
        entityId: o.id,
        entityType: 'REGISTRATION_ORDER',
        action: 'PAYMENT_RECONCILIATION_REQUIRED',
        afterData: {
          transactionId: current.id,
          status,
          reason,
          providerPaidAt: signedPaidAt?.toISOString() ?? null,
        },
      },
    });
  }

  return status;
}
