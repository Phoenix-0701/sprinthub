import { Inject, Injectable } from '@nestjs/common';
import type { RaceStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { notify } from './notifications.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { absent, conflict, transact } from '../registrations/transactions.js';
import { capturePayment } from '../registrations/settlement.js';
import { seatsOpenAt } from '../registrations/seat-window.js';
import { scopedOrder, waitingWave, audit } from './scope.js';
import type {
  ApproveInput,
  BibInput,
  ReconcileInput,
  RejectInput,
} from './operations.dto.js';
function beforeRace(status: RaceStatus) {
  if (['CANCELED', 'IN_PROGRESS', 'COMPLETED'].includes(status))
    conflict(
      'RACE_OPERATIONS_CLOSED',
      'Giải đã khóa thao tác duyệt và đổi BIB.',
    );
}
@Injectable()
export class OrderManagement {
  constructor(@Inject(PrismaService) private db: PrismaService) {}
  reconcile(user: string, id: string, d: ReconcileInput) {
    return transact(this.db, async (tx) => {
      const ref = await tx.manualBankTransfer.findUnique({
        where: { transactionId: id },
        select: { transaction: { select: { registrationId: true } } },
      });
      if (!ref) return absent();
      const { order: o, distance } = await scopedOrder(
        tx,
        user,
        ref.transaction.registrationId,
      );
      const p = await tx.paymentTransaction.findUniqueOrThrow({
        where: { id },
      });
      if (p.status !== 'PAYMENT_PENDING')
        conflict('PAYMENT_ALREADY_RECONCILED', 'Giao dịch đã được xử lý.');
      const now = new Date();
      if (d.isValid) {
        if (
          o.snapshotState !== 'CAPTURED' ||
          !o.amountDue?.eq(p.amount) ||
          o.currency !== p.currency
        )
          conflict(
            'PAYMENT_SNAPSHOT_MISMATCH',
            'Cần kiểm tra số tiền và đơn vị tiền của đơn.',
          );
        await capturePayment(tx, o, distance, p, now);
      } else {
        await tx.paymentTransaction.update({
          where: { id },
          data: { status: 'REJECTED' },
        });
        if (
          !o.settledPaymentTransactionId &&
          ['PAYMENT_PENDING', 'UNPAID', 'PAYMENT_REJECTED'].includes(
            o.paymentStatus,
          )
        ) {
          const retry =
            o.reservationStatus === 'CONFIRMED' &&
            o.approvalStatus === 'PENDING' &&
            seatsOpenAt(distance, now);
          await tx.registrationOrder.update({
            where: { id: o.id },
            data: {
              paymentStatus: 'PAYMENT_REJECTED',
              ...(retry
                ? {
                    reservationStatus: 'HELD',
                    paymentExpiresAt: new Date(+now + 30 * 60000),
                  }
                : o.reservationStatus === 'CONFIRMED'
                  ? { reservationStatus: 'RELEASED', paymentExpiresAt: null }
                  : {}),
            },
          });
        }
      }
      await tx.manualBankTransfer.update({
        where: { transactionId: id },
        data: { reconciledBy: user, reconciledAt: now },
      });
      const updated = await tx.paymentTransaction.findUniqueOrThrow({
        where: { id },
        include: { registrationOrder: { select: { paymentStatus: true } } },
      });
      const response = {
        maGiaoDich: id,
        maDangKy: o.id,
        ttGiaoDich: updated.status,
        ttThanhToan: updated.registrationOrder.paymentStatus,
      };
      await audit(
        tx,
        user,
        o.id,
        'MANUAL_RECONCILED',
        { ttGiaoDich: p.status, ttThanhToan: o.paymentStatus },
        response,
        d.lyDo,
      );
      return response;
    });
  }
  approve(user: string, id: string, d: ApproveInput) {
    return transact(this.db, async (tx) => {
      const { order: o, distance } = await scopedOrder(tx, user, id);
      beforeRace(distance.race.status);
      if (distance.timingCanceledAt)
        conflict('DISTANCE_CANCELED', 'Cự ly đã hủy.');
      if (o.approvalStatus !== 'PENDING' || o.paymentStatus !== 'PAID')
        conflict(
          'ORDER_NOT_APPROVABLE',
          'Đơn cần ở trạng thái chờ duyệt và đã thanh toán.',
        );
      const wave = d.maWave ?? o.waveId;
      if (wave) await waitingWave(tx, wave, distance.id);
      const used = new Set(
        (
          await tx.registrationOrder.findMany({
            where: { raceId: o.raceId, bibNumber: { not: null } },
            select: { bibNumber: true },
          })
        ).map((r) => r.bibNumber),
      );
      const prefix = distance.bibPrefix ?? '';
      let n = distance.bibStart;
      while (n <= distance.bibEnd && used.has(prefix + n)) n++;
      if (n > distance.bibEnd)
        conflict('BIB_RANGE_EXHAUSTED', 'Dải BIB của cự ly đã hết.');
      const response = {
        maDangKy: id,
        ttDuyet: 'APPROVED' as const,
        soBib: prefix + n,
        maQR: randomUUID(),
        maWave: wave,
      };
      await tx.registrationOrder.update({
        where: { id },
        data: {
          approvalStatus: 'APPROVED',
          bibNumber: response.soBib,
          qrCode: response.maQR,
          waveId: wave,
        },
      });
      await audit(
        tx,
        user,
        id,
        'REGISTRATION_APPROVED',
        { ttDuyet: o.approvalStatus },
        { ttDuyet: 'APPROVED', soBib: response.soBib, maWave: wave },
      );
      await notify(
        tx,
        id,
        o.raceId,
        'APPROVED',
        'Đơn ' +
          id +
          ' của bạn tại ' +
          distance.race.name +
          ' đã được duyệt. Số BIB: ' +
          response.soBib +
          '.',
      );
      return response;
    });
  }
  reject(user: string, id: string, d: RejectInput) {
    return transact(this.db, async (tx) => {
      const { order: o, distance } = await scopedOrder(tx, user, id);
      beforeRace(distance.race.status);
      if (o.approvalStatus !== 'PENDING')
        conflict('ORDER_ALREADY_DECIDED', 'Chỉ từ chối đơn đang chờ duyệt.');
      await tx.registrationOrder.update({
        where: { id },
        data: {
          approvalStatus: 'REJECTED',
          reservationStatus: 'RELEASED',
          paymentExpiresAt: null,
        },
      });
      let refundId: string | null = null;
      if (o.settledPaymentTransactionId) {
        const p = await tx.paymentTransaction.findUniqueOrThrow({
          where: { id: o.settledPaymentTransactionId },
          include: {
            refunds: {
              where: {
                status: { in: ['REQUESTED', 'PROCESSING', 'SUCCEEDED'] },
              },
            },
          },
        });
        const remaining = p.refunds.reduce(
          (amount, row) => amount.minus(row.amount),
          p.amount,
        );
        if (remaining.gt(0))
          refundId = (
            await tx.paymentRefund.create({
              data: {
                transactionId: p.id,
                amount: remaining,
                currency: p.currency,
                reason: 'REGISTRATION_REJECTED',
                reasonDetail: d.lyDoTuChoi,
                requestedByUserId: user,
                deduplicationKey: 'rejected:' + id,
              },
            })
          ).id;
      }
      await audit(
        tx,
        user,
        id,
        'REGISTRATION_REJECTED',
        { ttDuyet: o.approvalStatus },
        { ttDuyet: 'REJECTED', refundId },
        d.lyDoTuChoi,
      );
      await notify(
        tx,
        id,
        o.raceId,
        'REJECTED',
        'Đơn ' +
          id +
          ' tại ' +
          distance.race.name +
          ' bị từ chối. Lý do: ' +
          d.lyDoTuChoi,
      );
      return { maDangKy: id, ttDuyet: 'REJECTED', maYeuCauHoanTien: refundId };
    });
  }
  changeBib(user: string, id: string, d: BibInput) {
    return transact(this.db, async (tx) => {
      const { order: o, distance } = await scopedOrder(tx, user, id);
      beforeRace(distance.race.status);
      if (distance.timingCanceledAt)
        conflict('DISTANCE_CANCELED', 'Cự ly đã hủy.');
      if (o.approvalStatus !== 'APPROVED' || !o.bibNumber)
        conflict('BIB_NOT_ISSUED', 'Đơn chưa có BIB được cấp.');
      if (o.waveId) await waitingWave(tx, o.waveId, distance.id);
      const wave = d.maWaveMoi ?? o.waveId;
      if (wave && wave !== o.waveId) await waitingWave(tx, wave, distance.id);
      if (
        await tx.registrationOrder.count({
          where: { raceId: o.raceId, bibNumber: d.soBibMoi, id: { not: id } },
        })
      )
        conflict(
          'BIB_ALREADY_ASSIGNED',
          'Số BIB đã thuộc đơn khác trong giải.',
        );
      if (wave === o.waveId && d.soBibMoi === o.bibNumber)
        conflict('BIB_UNCHANGED', 'Thông tin BIB và wave chưa thay đổi.');
      await tx.registrationOrder.update({
        where: { id },
        data: { bibNumber: d.soBibMoi, waveId: wave },
      });
      await tx.bibChangeHistory.create({
        data: {
          registrationId: id,
          oldBibNumber: o.bibNumber,
          newBibNumber: d.soBibMoi,
          changedByUserId: user,
          reason: d.lyDoThayDoi,
        },
      });
      await audit(
        tx,
        user,
        id,
        'BIB_CHANGED',
        { soBib: o.bibNumber, maWave: o.waveId },
        { soBib: d.soBibMoi, maWave: wave },
        d.lyDoThayDoi,
      );
      return { maDangKy: id, soBib: d.soBibMoi, maWave: wave };
    });
  }
}
