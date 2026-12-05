import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
const base = 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
function canonical(p: Record<string, string>) {
  const q = new URLSearchParams();
  for (const k of Object.keys(p).sort()) q.append(k, p[k]);
  return q.toString();
}
function stamp(t: Date) {
  return new Date(+t + 7 * 3600000)
    .toISOString()
    .slice(0, 19)
    .replace(/[-T:]/g, '');
}
function payDate(s: string | undefined) {
  if (!s || !/^\d{14}$/.test(s)) return null;
  const date = new Date(
    s.slice(0, 4) +
      '-' +
      s.slice(4, 6) +
      '-' +
      s.slice(6, 8) +
      'T' +
      s.slice(8, 10) +
      ':' +
      s.slice(10, 12) +
      ':' +
      s.slice(12, 14) +
      '+07:00',
  );
  return Number.isFinite(+date) && stamp(date) === s ? date : null;
}
@Injectable()
export class VnpayGateway {
  constructor(@Inject(ConfigService) private config: ConfigService) {}
  private keys() {
    const tmn = this.config.get<string>('VNP_TMN_CODE'),
      secret = this.config.get<string>('VNP_HASH_SECRET');
    if (!tmn || !secret)
      throw new ServiceUnavailableException('Chưa cấu hình VNPay Sandbox.');
    return { tmn, secret };
  }
  checkout(
    id: string,
    amount: number,
    returnUrl: string,
    ip: string,
    now: Date,
    expiry: Date,
  ) {
    const { tmn, secret } = this.keys();
    const expected =
      this.config.get<string>('VNP_RETURN_URL') ||
      new URL(
        '/payments/return',
        this.config.getOrThrow<string>('FRONTEND_URL'),
      ).href;
    if (returnUrl !== expected)
      throw new BadRequestException('returnUrl khác URL trả về đã cấu hình.');
    if (amount < 5000 || amount > 1000000000)
      throw new BadRequestException(
        'VNPay Sandbox hỗ trợ 5.000 đến 1.000.000.000 VND. Có thể chọn chuyển khoản.',
      );
    const host = ip.replace(/^::ffff:/, '');
    const data = canonical({
      vnp_Version: '2.1.0',
      vnp_Command: 'pay',
      vnp_TmnCode: tmn,
      vnp_Amount: String(amount * 100),
      vnp_CurrCode: 'VND',
      vnp_TxnRef: id,
      vnp_OrderInfo: 'Sprinthub ' + id,
      vnp_OrderType: 'other',
      vnp_Locale: 'vn',
      vnp_ReturnUrl: returnUrl,
      vnp_IpAddr: isIP(host) ? host : '127.0.0.1',
      vnp_CreateDate: stamp(now),
      vnp_ExpireDate: stamp(expiry),
    });
    return (
      base +
      '?' +
      data +
      '&vnp_SecureHash=' +
      createHmac('sha512', secret).update(data).digest('hex')
    );
  }
  verify(input: unknown) {
    const { tmn, secret } = this.keys();
    if (!input || typeof input !== 'object' || Array.isArray(input))
      return null;
    const p: Record<string, string> = {};
    for (const [k, v] of Object.entries(input)) {
      if (
        !/^vnp_[A-Za-z0-9]+$/.test(k) ||
        typeof v !== 'string' ||
        v.length > 2048
      )
        return null;
      if (k !== 'vnp_SecureHash' && k !== 'vnp_SecureHashType') p[k] = v;
    }
    const sig = (input as Record<string, string>).vnp_SecureHash;
    if (
      !/^[a-f\d]{128}$/i.test(sig ?? '') ||
      !timingSafeEqual(
        createHmac('sha512', secret).update(canonical(p)).digest(),
        Buffer.from(sig, 'hex'),
      ) ||
      p.vnp_TmnCode !== tmn
    )
      return null;
    if (
      !/^\d{1,12}$/.test(p.vnp_Amount) ||
      !/^\w{1,100}$/.test(p.vnp_TxnRef ?? '') ||
      !/^\d{1,20}$/.test(p.vnp_TransactionNo) ||
      !/^\d{2}$/.test(p.vnp_ResponseCode) ||
      !/^\d{2}$/.test(p.vnp_TransactionStatus)
    )
      return null;
    return {
      ref: p.vnp_TxnRef,
      providerRef: p.vnp_TransactionNo,
      amount100: Number(p.vnp_Amount),
      currency: p.vnp_CurrCode ?? 'VND',
      response: p.vnp_ResponseCode,
      status: p.vnp_TransactionStatus,
      paidAt: payDate(p.vnp_PayDate),
      canonical: canonical(p),
    };
  }
}
