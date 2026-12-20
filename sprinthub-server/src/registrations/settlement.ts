import { randomUUID } from 'node:crypto';
import type {
  Prisma,
  PaymentTransaction,
  RegistrationOrder,
  RaceDistance,
  RefundReason,
} from '@prisma/client';
import type { Tx } from '../auth/auth.database.js';
import { taken, paidMail } from './transactions.js';
import { seatsOpenAt } from './seat-window.js';
import { shortId } from '../operations/notifications.js';
// Cùng tiêu chí cho thư xác nhận và xử lý đơn còn chờ duyệt lúc xuất phát.
export const freeOrderEvidence = {
  snapshotState: 'CAPTURED',
  amountDue: 0,
  settledPaymentTransactionId: null,
  manualHoldTransactionId: null,
  paymentTransactions: {
    none: { status: { notIn: ['FAILED', 'REJECTED', 'EXPIRED', 'CANCELED'] } },
  },
} satisfies Prisma.RegistrationOrderWhereInput;

function unallocatedPayment(started: boolean, canceled: boolean) {
  return {
    paymentStatus: 'PAID_WAITLIST_OR_REFUND',
    reservationStatus: canceled || started ? 'RELEASED' : 'WAITLIST',
    ...(started && !canceled ? { approvalStatus: 'REJECTED' as const } : {}),
    manualHoldTransactionId: null,
    paymentExpiresAt: null,
  } as const;
}

// A rejected receipt may have shielded an earlier IPN. Requests still in
// progress do not reduce the money held, and must not be created again.
export async function outstandingPayment(
  tx: Tx,
  order: RegistrationOrder,
  distance: Parameters<typeof seatsOpenAt>[0],
) {
  const received = await tx.paymentTransaction.findMany({
    where: {
      registrationId: order.id,
      status: {
        in: [
          'SUCCESS',
          'PAID_AFTER_CUTOFF',
          'PAID_OVER_CAPACITY',
          'PAID_REFUND_REQUIRED',
          'OVERPAID_REFUND_REQUIRED',
        ],
      },
    },
    select: {
      amount: true,
      refunds: {
        where: { status: { in: ['REQUESTED', 'PROCESSING', 'SUCCEEDED'] } },
        select: { status: true, amount: true },
      },
    },
  });
  const outstanding = received.some(({ amount, refunds }) => {
    const remaining = refunds.reduce(
      (balance, r) =>
        r.status === 'SUCCEEDED' ? balance.minus(r.amount) : balance,
      amount,
    );
    return remaining.gt(0) || refunds.some((r) => r.status !== 'SUCCEEDED');
  });
  if (!outstanding) return null;
  const started =
    !!distance.timingClosedAt ||
    ['IN_PROGRESS', 'COMPLETED'].includes(distance.race.status);
  const canceled =
    !!distance.timingCanceledAt ||
    distance.race.status === 'CANCELED' ||
    ['CANCELED', 'REJECTED'].includes(order.approvalStatus);
  return unallocatedPayment(started, canceled);
}

export async function capturePayment(
  tx: Tx,
  o: RegistrationOrder,
  distance: Parameters<typeof seatsOpenAt>[0] &
    Pick<RaceDistance, 'id' | 'capacity'>,
  current: PaymentTransaction,
  now: Date,
  payment: { channel: 'MANUAL' } | { channel: 'VNPAY'; paidAt: Date | null },
) {
  const overpaid =
    !!o.settledPaymentTransactionId ||
    [
      'PAID',
      'PARTIALLY_REFUNDED',
      'REFUNDED',
      'PAID_WAITLIST_OR_REFUND',
    ].includes(o.paymentStatus);
  const cancellation: RefundReason | null =
    o.approvalStatus === 'REJECTED'
      ? 'REGISTRATION_REJECTED'
      : distance.timingCanceledAt
        ? 'DISTANCE_CANCELED'
        : distance.race.status === 'CANCELED'
          ? 'RACE_CANCELED'
          : o.approvalStatus === 'CANCELED' || o.paymentStatus === 'CANCELED'
            ? 'ORDER_CANCELED'
            : null;
  const canceled = !!cancellation;
  const started =
    !!distance.timingClosedAt ||
    ['IN_PROGRESS', 'COMPLETED'].includes(distance.race.status);
  const stillHeld =
    o.reservationStatus === 'HELD' &&
    !!o.paymentExpiresAt &&
    o.paymentExpiresAt > now;
  const signedPaidAt = payment.channel === 'VNPAY' ? payment.paidAt : null;
  const manualSeat =
    o.reservationStatus === 'CONFIRMED' &&
    o.paymentStatus === 'PAYMENT_PENDING';
  const pendingReceipt = manualSeat ? o.manualHoldTransactionId : null;
  // Only the linked receipt may settle its reserved seat after the roster locks.
  const ownsReceipt =
    payment.channel === 'MANUAL' && pendingReceipt === current.id;
  // A delayed signed IPN can prove it belongs to the same original reservation.
  // The receipt stores that deadline even after paymentExpiresAt has been cleared.
  const receipt =
    signedPaidAt && pendingReceipt
      ? await tx.paymentTransaction.findFirst({
          where: {
            id: pendingReceipt,
            registrationId: o.id,
            status: 'PAYMENT_PENDING',
            manualBankTransfer: { is: { reconciledAt: null } },
          },
          select: { holdExpiresAtSnapshot: true },
        })
      : null;
  const originalExpiry =
    o.reservationStatus === 'HELD'
      ? o.paymentExpiresAt
      : receipt?.holdExpiresAtSnapshot;
  // VNPay reports whole seconds. A timestamp in the cutoff second must not
  // establish a historical exception if its order relative to the cutoff is ambiguous.
  const endOfPaidSecond = signedPaidAt && new Date(+signedPaidAt + 999);
  const paidDuringOriginalHold = !!(
    signedPaidAt &&
    endOfPaidSecond &&
    signedPaidAt <= now &&
    +signedPaidAt >= Math.floor(+current.transactionTime / 1000) * 1000 &&
    current.holdExpiresAtSnapshot &&
    originalExpiry &&
    +current.holdExpiresAtSnapshot === +originalExpiry &&
    endOfPaidSecond < originalExpiry &&
    seatsOpenAt(distance, endOfPaidSecond, true)
  );
  let reason: RefundReason | null = null;
  if (overpaid) reason = 'OVERPAYMENT';
  else if (cancellation) reason = cancellation;
  else if (started) reason = 'LATE_PAYMENT_REGISTRATION_LOCKED';
  else if (
    !ownsReceipt &&
    !seatsOpenAt(distance, now) &&
    !paidDuringOriginalHold
  )
    reason = 'LATE_PAYMENT_REGISTRATION_LOCKED';
  else if (
    !ownsReceipt &&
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
        : cancellation
          ? 'PAID_REFUND_REQUIRED'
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
        manualHoldTransactionId: null,
        paymentExpiresAt: null,
      },
    });
    await paidMail(tx, o.id);
  } else {
    // A late IPN gets its own refund. Do not release a different pending receipt.
    if (!overpaid && !(manualSeat && !canceled && !ownsReceipt))
      await tx.registrationOrder.update({
        where: { id: o.id },
        data: unallocatedPayment(started, canceled),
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

// Reserve only the balance still available. A request is an accounting
// record for the organizer and does not initiate a payment at the bank.
export async function requestCancellationRefunds(
  tx: Tx,
  raceId: string,
  actor: string,
  reason: string,
  distanceId?: string,
) {
  return requestRemainders(
    tx,
    raceId,
    actor,
    reason,
    distanceId ? 'DISTANCE_CANCELED' : 'RACE_CANCELED',
    distanceId,
  );
}

// The organizer holds the race lock. A signed IPN that wins the lock first is
// settled here. An IPN arriving later goes through capturePayment instead.
export async function closePendingSettlements(
  tx: Tx,
  raceId: string,
  actor: string,
) {
  const reason = 'Giải đã xuất phát khi đơn đã thanh toán còn chờ duyệt.';
  await requestRemainders(
    tx,
    raceId,
    actor,
    reason,
    'LATE_PAYMENT_REGISTRATION_LOCKED',
  );
  // No settlement exists for a free order. Require its captured price and
  // exclude ambiguous transactions, even if the settlement link is empty.
  const free = await tx.registrationOrder.findMany({
    where: {
      raceId,
      ...freeOrderEvidence,
      approvalStatus: 'PENDING',
      paymentStatus: 'PAID',
    },
    select: {
      id: true,
      reservationStatus: true,
      registrationEntry: { select: { runnerId: true } },
    },
  });
  if (!free.length) return;
  const reasonFree = 'Đơn miễn phí chưa được duyệt khi giải xuất phát.';
  await tx.registrationOrder.updateMany({
    where: { id: { in: free.map((o) => o.id) }, approvalStatus: 'PENDING' },
    data: {
      approvalStatus: 'REJECTED',
      reservationStatus: 'RELEASED',
      paymentExpiresAt: null,
    },
  });
  await tx.auditLog.createMany({
    data: free.map((o) => ({
      actorUserId: actor,
      entityType: 'REGISTRATION_ORDER',
      entityId: o.id,
      action: 'REGISTRATION_REJECTED',
      reason: reasonFree,
      beforeData: {
        approvalStatus: 'PENDING',
        reservationStatus: o.reservationStatus,
      },
      afterData: {
        approvalStatus: 'REJECTED',
        reservationStatus: 'RELEASED',
        amountDue: 0,
      },
    })),
  });
  const notices = free.map((o) => ({
    id: randomUUID(),
    raceId,
    userId: o.registrationEntry!.runnerId,
    eventKey: 'REJECTED:' + o.id,
    message: 'Đơn ' + shortId(o.id) + ' bị từ chối. ' + reasonFree,
  }));
  await tx.raceNotification.createMany({ data: notices });
  await tx.outboxJob.createMany({
    data: notices.map((n) => ({
      type: 'SEND_NOTIFICATION' as const,
      deduplicationKey: 'registration-notice:' + n.id,
      payload: { channel: 'ORDER_DECISION_EMAIL', notificationId: n.id },
    })),
  });
}

async function requestRemainders(
  tx: Tx,
  raceId: string,
  actor: string,
  reason: string,
  cause: RefundReason,
  distanceId?: string,
) {
  const closing = cause === 'LATE_PAYMENT_REGISTRATION_LOCKED';
  const payments = await tx.paymentTransaction.findMany({
    where: {
      status: 'SUCCESS',
      settledForOrder: {
        raceId,
        registrationEntry: { distanceId },
        approvalStatus: closing ? 'PENDING' : undefined,
        paymentStatus: { in: ['PAID', 'PARTIALLY_REFUNDED'] },
      },
    },
    select: {
      id: true,
      registrationId: true,
      amount: true,
      currency: true,
      refunds: {
        where: { status: { in: ['SUCCEEDED', 'REQUESTED', 'PROCESSING'] } },
        select: { amount: true },
      },
    },
  });
  const requests = payments.flatMap((p) => {
    const remaining = p.refunds.reduce((a, r) => a.minus(r.amount), p.amount);

    return remaining.gt(0)
      ? [
          {
            transactionId: p.id,
            amount: remaining,
            currency: p.currency,
            reason: cause,
            reasonDetail: reason,
            requestedByUserId: actor,
            deduplicationKey: 'cancel:' + cause + ':' + p.id,
          },
        ]
      : [];
  });
  if (requests.length) await tx.paymentRefund.createMany({ data: requests });
  if (closing && payments.length) {
    await tx.registrationOrder.updateMany({
      where: {
        raceId,
        approvalStatus: 'PENDING',
        settledPaymentTransactionId: { in: payments.map((p) => p.id) },
      },
      data: {
        approvalStatus: 'REJECTED',
        reservationStatus: 'RELEASED',
        paymentExpiresAt: null,
      },
    });
    await tx.auditLog.createMany({
      data: payments.map((p) => ({
        actorUserId: actor,
        entityId: p.registrationId,
        entityType: 'REGISTRATION_ORDER',
        action: 'PAYMENT_RECONCILIATION_REQUIRED',
        reason,
        beforeData: { approvalStatus: 'PENDING' },
        afterData: {
          approvalStatus: 'REJECTED',
          transactionId: p.id,
          reason: cause,
        },
      })),
    });
  }
}
