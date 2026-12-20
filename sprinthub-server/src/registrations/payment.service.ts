import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Tx } from '../auth/auth.database.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { conflict, hash, locked, once, transact } from './transactions.js';
import { receipt, type Upload } from './files.js';
import { VnpayGateway } from './vnpay.js';
import type { ManualInput, OnlineInput } from './registration.dto.js';
import { capturePayment } from './settlement.js';
import { requirePaymentAccount } from '../races/payment-account.js';
import { seatsOpenAt } from './seat-window.js';
const provider = 'VNPAY_SANDBOX';
const ack = (RspCode: string, Message: string) => ({ RspCode, Message });
async function payable(
  tx: Tx,
  id: string,
  user: string,
  now: Date,
  manual = false,
) {
  const { order: o, distance } = await locked(tx, id, user);
  if (
    !seatsOpenAt(distance, now) ||
    !['UNPAID', 'PAYMENT_PENDING', 'PAYMENT_REJECTED'].includes(
      o.paymentStatus,
    ) ||
    o.approvalStatus !== 'PENDING' ||
    o.snapshotState !== 'CAPTURED' ||
    !o.amountDue?.gt(0)
  )
    conflict('ORDER_NOT_PAYABLE', 'Đơn không thể thanh toán.');
  if (
    o.reservationStatus !== 'HELD' ||
    !o.paymentExpiresAt ||
    o.paymentExpiresAt <= now
  )
    conflict('HOLD_NOT_ACTIVE', 'Suất đã hết hạn hoặc đang chờ đối soát.');
  if (manual) requirePaymentAccount(distance.race);
  return {
    amount: o.amountDue.toNumber(),
    currency: o.currency,
    expiry: o.paymentExpiresAt,
  };
}
@Injectable()
export class PaymentService {
  constructor(
    @Inject(PrismaService) private db: PrismaService,
    @Inject(VnpayGateway) private gateway: VnpayGateway,
  ) {}
  online(user: string, key: string | undefined, d: OnlineInput, ip: string) {
    return transact(this.db, (tx) =>
      once(tx, user, '/payments/online/create', key, d, async () => {
        const now = new Date(),
          o = await payable(tx, d.maDangKy, user, now),
          id = randomUUID().replaceAll('-', '');
        const paymentUrl = this.gateway.checkout(
          id,
          o.amount,
          d.returnUrl,
          ip,
          now,
          o.expiry,
        );
        await tx.paymentTransaction.create({
          data: {
            id,
            registrationId: d.maDangKy,
            amount: o.amount,
            currency: o.currency,
            holdExpiresAtSnapshot: o.expiry,
            onlinePayment: { create: { gatewayName: provider } },
          },
        });
        await tx.registrationOrder.update({
          where: { id: d.maDangKy },
          data: { paymentStatus: 'PAYMENT_PENDING' },
        });
        return {
          maGiaoDich: id,
          maDangKy: d.maDangKy,
          soTien: o.amount,
          tienTe: o.currency,
          paymentUrl,
        };
      }),
    );
  }
  manual(user: string, key: string | undefined, d: ManualInput, f?: Upload) {
    const mime = receipt(f),
      bytes = f!.buffer;
    return transact(this.db, (tx) =>
      once(
        tx,
        user,
        '/payments/manual-transfer',
        key,
        {
          maDangKy: d.maDangKy,
          ghiChuChuyenKhoan: d.ghiChuChuyenKhoan,
          receiptHash: hash(bytes),
        },
        async () => {
          const o = await payable(tx, d.maDangKy, user, new Date(), true),
            id = randomUUID();
          await tx.paymentTransaction.create({
            data: {
              id,
              registrationId: d.maDangKy,
              amount: o.amount,
              currency: o.currency,
              holdExpiresAtSnapshot: o.expiry,
              manualBankTransfer: {
                create: {
                  receiptImageUrl: 'db:manual-receipt/' + id,
                  receiptContent: new Uint8Array(bytes),
                  receiptMime: mime,
                  transferNote: d.ghiChuChuyenKhoan,
                },
              },
            },
          });
          await tx.registrationOrder.update({
            where: { id: d.maDangKy },
            data: {
              paymentStatus: 'PAYMENT_PENDING',
              reservationStatus: 'CONFIRMED',
              manualHoldTransactionId: id,
              paymentExpiresAt: null,
            },
          });
          return {
            maGiaoDich: id,
            maDangKy: d.maDangKy,
            soTien: o.amount,
            tienTe: o.currency,
            ttThanhToan: 'PAYMENT_PENDING',
          };
        },
      ),
    );
  }
  async callback(input: unknown) {
    const p = this.gateway.verify(input);
    if (!p) return ack('97', 'Invalid signature or parameters');
    return transact(this.db, async (tx) => {
      const attempt = await tx.onlinePayment.findUnique({
        where: { transactionId: p.ref },
        include: { transaction: true },
      });
      if (!attempt || attempt.gatewayName !== provider)
        return ack('01', 'Order not found');
      const { order: o, distance } = await locked(
        tx,
        attempt.transaction.registrationId,
      );
      const current = await tx.paymentTransaction.findUniqueOrThrow({
        where: { id: p.ref },
        include: { onlinePayment: true },
      });
      const eventId = [p.ref, p.providerRef, p.response, p.status].join(':'),
        digest = hash(p.canonical),
        now = new Date();
      const prev = await tx.paymentWebhookEvent.findUnique({
        where: { provider_eventId: { provider, eventId } },
      });
      if (prev) {
        if (prev.payloadHash !== digest)
          return ack('99', 'Conflicting callback');
        return prev.errorCode
          ? ack(prev.errorCode, 'Previously rejected')
          : ack('02', 'Already confirmed');
      }
      const record = async (code?: string) => {
        await tx.paymentWebhookEvent.create({
          data: {
            provider,
            eventId,
            transactionId: p.ref,
            payload: {
              providerRef: p.providerRef,
              providerPaidAt: p.paidAt?.toISOString() ?? null,
              amount100: p.amount100,
              currency: p.currency,
              response: p.response,
              status: p.status,
            },
            payloadHash: digest,
            signatureVerified: true,
            status: code ? 'REJECTED' : 'PROCESSED',
            processedAt: now,
            errorCode: code,
          },
        });
      };
      const captured = [
        'SUCCESS',
        'OVERPAID_REFUND_REQUIRED',
        'PAID_OVER_CAPACITY',
        'PAID_AFTER_CUTOFF',
        'PAID_REFUND_REQUIRED',
      ].includes(current.status);
      if (
        !current.amount.mul(100).equals(p.amount100) ||
        p.currency !== current.currency
      ) {
        if (!captured)
          await tx.paymentTransaction.update({
            where: { id: p.ref },
            data: { status: 'AMOUNT_MISMATCH_HOLD' },
          });
        await record('04');
        return ack('04', 'Invalid amount or currency');
      }
      if (captured) {
        if (
          p.response === '00' &&
          p.status === '00' &&
          current.onlinePayment?.providerTransactionId !== p.providerRef
        ) {
          await record('99');
          return ack('99', 'Provider reference conflict');
        }
        await record();
        return ack('02', 'Already confirmed');
      }
      if (p.response !== '00' || p.status !== '00') {
        await tx.paymentTransaction.update({
          where: { id: p.ref },
          data: { status: p.response === '24' ? 'CANCELED' : 'FAILED' },
        });
        await record();
        return ack('00', 'Confirm Success');
      }
      if (p.providerRef === '0') {
        await record('99');
        return ack('99', 'Invalid provider reference');
      }
      const duplicate = await tx.onlinePayment.findUnique({
        where: {
          gatewayName_providerTransactionId: {
            gatewayName: provider,
            providerTransactionId: p.providerRef,
          },
        },
      });
      if (duplicate && duplicate.transactionId !== p.ref) {
        await record('99');
        return ack('99', 'Provider reference conflict');
      }
      await tx.onlinePayment.update({
        where: { transactionId: p.ref },
        data: { providerTransactionId: p.providerRef },
      });
      await capturePayment(tx, o, distance, current, now, {
        channel: 'VNPAY',
        paidAt: p.paidAt,
      });
      await record();
      return ack('00', 'Confirm Success');
    });
  }
}
