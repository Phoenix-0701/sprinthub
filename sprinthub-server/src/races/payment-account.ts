import { ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Race } from '@prisma/client';
import type { Tx } from '../auth/auth.database.js';
import { owner } from '../configuration/scope.js';

type Bank = Pick<Race, 'paymentBankName' | 'paymentAccountNumber'>;
export function bankDetails(r: Bank) {
  return r.paymentBankName && r.paymentAccountNumber
    ? { tenNganHang: r.paymentBankName, soTaiKhoan: r.paymentAccountNumber }
    : null;
}

export function requirePaymentAccount(r: Bank) {
  if (!bankDetails(r))
    throw new ConflictException({
      code: 'PAYMENT_ACCOUNT_REQUIRED',
      message: 'BTC chưa cấu hình tên ngân hàng và số tài khoản nhận tiền.',
    });
}

export async function lockPaymentSettings(tx: Tx, user: string, id: string) {
  const { status } = await owner(tx, user, id);
  if (status === 'COMPLETED' || status === 'CANCELED')
    throw new ConflictException('Giải đã kết thúc hoặc đã hủy.');
  return tx.race.findUniqueOrThrow({
    where: { id },
    select: {
      paymentBankName: true,
      paymentAccountNumber: true,
      paymentQrImage: true,
    },
  });
}

export function qrVersion(image: string | null) {
  return {
    qrSha256: image ? createHash('sha256').update(image).digest('hex') : null,
  };
}

export function paymentAudit(r: Bank & Pick<Race, 'paymentQrImage'>) {
  return {
    bank: r.paymentBankName,
    lastFour: r.paymentAccountNumber?.slice(-4) ?? null,
    ...qrVersion(r.paymentQrImage),
  };
}
