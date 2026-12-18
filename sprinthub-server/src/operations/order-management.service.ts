import { bibPlan, bibSource, inRange } from '../configuration/bibs.js';
import { Inject, Injectable } from '@nestjs/common';
import type { RaceStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { notify } from './notifications.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { absent, conflict, transact } from '../registrations/transactions.js';
import {
  capturePayment,
  outstandingPayment,
} from '../registrations/settlement.js';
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
      // Do not infer which of several legacy receipts owns a confirmed seat.
      if (
        o.reservationStatus === 'CONFIRMED' &&
        o.paymentStatus === 'PAYMENT_PENDING' &&
        !o.manualHoldTransactionId
      )
        conflict(
          'MANUAL_HOLD_REVIEW_REQUIRED',
          'Cần đối chiếu biên lai giữ suất của đơn cũ trước khi duyệt.',
        );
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
        await capturePayment(tx, o, distance, p, now, { channel: 'MANUAL' });
      } else {
        await tx.paymentTransaction.update({
          where: { id },
          data: { status: 'REJECTED' },
        });
        if (
          !o.settledPaymentTransactionId &&
          (!o.manualHoldTransactionId || o.manualHoldTransactionId === id) &&
          ['PAYMENT_PENDING', 'UNPAID', 'PAYMENT_REJECTED'].includes(
            o.paymentStatus,
          )
        ) {
          const outstanding = await outstandingPayment(tx, o, distance);
          const retry =
            !outstanding &&
            o.reservationStatus === 'CONFIRMED' &&
            o.manualHoldTransactionId === id &&
            o.approvalStatus === 'PENDING' &&
            seatsOpenAt(distance, now);
          await tx.registrationOrder.update({
            where: { id: o.id },
            data: outstanding ?? {
              paymentStatus: 'PAYMENT_REJECTED',
              manualHoldTransactionId: null,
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
      const { bib } = bibPlan(
        await tx.raceDistance.findMany({ where: { raceId: o.raceId } }),
        await bibSource(tx, o.raceId),
        distance.id,
      );
      if (!bib) conflict('BIB_RANGE_EXHAUSTED', 'Dải BIB của cự ly đã hết.');
      const response = {
        maDangKy: id,
        ttDuyet: 'APPROVED' as const,
        soBib: bib,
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
      if (!inRange(distance, d.soBibMoi))
        conflict(
          'BIB_OUT_OF_RANGE',
          'BIB cần khớp tiền tố và dải số của cự ly.',
        );
      if (wave && wave !== o.waveId) {
        await waitingWave(tx, wave, distance.id);
        if (o.waveId) {
          const old = await tx.startWave.findUniqueOrThrow({
            where: { id: o.waveId },
          });
          const next = await tx.startWave.findUniqueOrThrow({
            where: { id: wave },
          });
          if (
            !old.scheduledStartTime ||
            !next.scheduledStartTime ||
            next.scheduledStartTime <= old.scheduledStartTime
          )
            conflict(
              'WAVE_MUST_BE_LATER',
              'Cần lịch dự kiến của cả hai wave và chỉ được chuyển sang wave muộn hơn.',
            );
        }
      }
      if (
        await tx.registrationOrder.count({
          where: { raceId: o.raceId, bibNumber: d.soBibMoi, id: { not: id } },
        })
      )
        conflict(
          'BIB_ALREADY_ASSIGNED',
          'Số BIB đã thuộc đơn khác trong giải.',
        );
      if (d.soBibMoi !== o.bibNumber) {
        const pools = await tx.raceDistance.findMany({
          where: { raceId: o.raceId },
        });
        const used = await bibSource(tx, o.raceId);
        const changed = used.map((r) =>
          r.bibNumber === o.bibNumber ? { ...r, bibNumber: d.soBibMoi } : r,
        );
        if (bibPlan(pools, changed).missing > bibPlan(pools, used).missing)
          conflict(
            'BIB_POOL_CONFLICT',
            'Đổi BIB này sẽ làm thiếu số cho cự ly khác.',
          );
      }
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
