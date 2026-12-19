"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Shell } from "@/components/ui";
import { fmtMoney } from "@/lib/format";
import { orderState, useRegistration, type PendingPayment } from "@/lib/registrations";
import { sx } from "@/lib/sx";
import { useT } from "@/lib/i18n";

/**
 * VNPAY chuyển người dùng về đây (VNP_RETURN_URL). Kết quả trên URL chỉ để hiển thị;
 * trạng thái thật của đơn do IPN (API-43) cập nhật, nên trang hỏi lại API-41 vài lần.
 */
export default function Page() {
  return (
    <Suspense>
      <PaymentReturn />
    </Suspense>
  );
}

const noop = () => () => {};
const readPending = () => window.sessionStorage.getItem("sprinthub.pendingPayment");

function PaymentReturn() {
  const q = useSearchParams();
  const { t } = useT();
  const raw = useSyncExternalStore(noop, readPending, () => null);
  const pending = useMemo<PendingPayment | null>(() => {
    try {
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }, [raw]);
  const code = q.get("vnp_ResponseCode");
  const ok = code === "00";
  const amount = Number(q.get("vnp_Amount") ?? 0) / 100;
  // Hỏi lại trạng thái đơn mỗi 3 giây trong 1 phút đầu.
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setTimedOut(true), 60_000);
    return () => clearTimeout(id);
  }, []);
  const order = useRegistration(pending?.maDangKy, (query) => (ok && !timedOut && query.state.data?.ttThanhToan !== "PAID" ? 3000 : false));
  const paid = order.data?.ttThanhToan === "PAID";
  const waiting = ok && !paid;

  const [title, tone] = paid
    ? [t("Thanh toán thành công"), "#00695E"]
    : ok
      ? [t("Đang xác nhận thanh toán"), "#123F8C"]
      : code
        ? [t("Thanh toán chưa thành công"), "#A8340A"]
        : [t("Không có thông tin thanh toán"), "#3A4663"];

  return (
    <Shell>
      <main style={sx("max-width:640px;margin:0 auto;padding:48px clamp(16px,3vw,48px) 64px")}>
        <h1 style={sx(`margin:0;font-size:24px;font-weight:900;color:${tone}`)}>{title}</h1>
        <p style={sx("margin:8px 0 0;color:#3A4663;text-wrap:pretty")}>
          {paid
            ? t("Hệ thống đã ghi nhận lệ phí. Đơn của bạn đang chờ ban tổ chức duyệt và cấp BIB.")
            : ok
              ? t("VNPAY báo đã trừ tiền. Hệ thống đang chờ VNPAY gửi xác nhận, thường mất vài giây.")
              : code
                ? t("VNPAY trả mã {code}. Bạn chưa bị trừ tiền, hoặc tiền sẽ được hoàn theo quy định của ngân hàng. Bạn có thể thanh toán lại khi suất còn được giữ.", { code })
                : t("Trang này dùng để nhận kết quả từ cổng thanh toán. Hãy xem đơn của bạn trong Trang của tôi.")}
        </p>

        {(amount > 0 || order.data) && (
          <dl style={sx("margin:20px 0 0;padding:16px 20px;display:grid;grid-template-columns:auto 1fr;gap:6px 16px;background:#fff;border:1px solid #E2E8F0;border-radius:8px")}>
            {amount > 0 && (<><dt style={sx("color:#56617A")}>{t("Số tiền")}</dt><dd style={sx("margin:0;text-align:right;font-weight:700")}>{fmtMoney(amount)}</dd></>)}
            {q.get("vnp_TxnRef") && (<><dt style={sx("color:#56617A")}>{t("Mã giao dịch")}</dt><dd style={sx("margin:0;text-align:right;font-variant-numeric:tabular-nums;overflow-wrap:anywhere")}>{q.get("vnp_TxnRef")}</dd></>)}
            {order.data && (
              <>
                <dt style={sx("color:#56617A")}>{t("Trạng thái đơn")}</dt>
                <dd style={sx("margin:0;text-align:right")}>
                  <span style={sx(`font-variant-numeric:tabular-nums;font-size:13px;font-weight:700;padding:4px 8px;border-radius:4px;background:${orderState(order.data)[1]};color:${orderState(order.data)[2]}`)}>{orderState(order.data)[0]}</span>
                </dd>
              </>
            )}
          </dl>
        )}

        {waiting && order.data && timedOut && (
          <p style={sx("margin:12px 0 0;font-size:14px;color:#56617A;text-wrap:pretty")}>
            {t("Chưa nhận được xác nhận. Khi chạy thử trên máy cá nhân, VNPAY không gọi được về localhost nên đơn sẽ ở PAYMENT_PENDING; trạng thái cập nhật khi máy chủ nhận IPN.")}
          </p>
        )}

        <div style={sx("display:flex;flex-wrap:wrap;gap:10px;margin-top:24px")}>
          <Link href="/cua-toi" style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 24px;background:#FF5A1F;color:#0F1A36;font-weight:800;text-decoration:none;border-radius:6px")}>{t("Đến trang của tôi")}</Link>
          {!ok && code && pending && (
            <Link href={`/giai/${pending.maGiai}/dang-ky?don=${pending.maDangKy}`} style={sx("display:inline-flex;align-items:center;min-height:44px;padding:0 24px;border:1.5px solid #0F1A36;font-weight:700;text-decoration:none;border-radius:6px")}>{t("Thanh toán lại")}</Link>
          )}
        </div>
      </main>
    </Shell>
  );
}
