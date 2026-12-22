"use client";

import { cloneElement, isValidElement } from "react";

import { useRouter } from "next/navigation";
import Image from "next/image";
import { useEffect, useId, useMemo, useState } from "react";
import { H2, area, btnD, btnL, btnN, btnO, inp, lbl, tag } from "@/components/AdminShell";
import { Notice } from "@/components/ui";
import { OrganizerTerms } from "@/components/OrganizerTerms";
import { apiBlob, errorText, saveBlob } from "@/lib/api";
import { fmtDate, fmtMoney } from "@/lib/format";
import {
  addDistance, addWave, cancelRace, canEditCore, cloneRace, createRace, defaultAgeGroups, deleteDistance, deleteStation, deleteWave,
  editDistance, editStation, isoToClock, isoToDay, moveWave, removePaymentQr, saveAgeGroups, savePaymentAccount, saveRace, saveRoute, submitProof, uploadPaymentQr, useRefreshRace, vnToIso,
  type AgeForm, type OrgRaceDetail, type RaceForm, type StationForm,
} from "@/lib/organizer";
import type { Distance } from "@/lib/races";
import { activeDistances, sortDistances } from "@/lib/races";
import { tr, useT } from "@/lib/i18n";
import { gpxFromDataUrl, gpxText, gpxTrack, stationAt } from "@/lib/gpx";
import { NO_ROUTE, freeGpx, parseVia, readRoute, viaText, writeRoute, type RouteInfo } from "@/lib/route-info";
import { findPlace, streetsAlong } from "@/lib/streets";
import { sx } from "@/lib/sx";

/* ---------- Mảnh dùng chung ---------- */

function Field({ id, label, hint, err, full, req, children }: { id: string; label: string; hint?: string; err?: string; full?: boolean; req?: boolean; children: React.ReactNode }) {
  const { t } = useT();
  return (
    <div style={full ? sx("grid-column:1/-1") : undefined}>
      <label data-req={req || undefined} htmlFor={id} style={lbl}>{t(label)}</label>
      {req && isValidElement(children) ? cloneElement(children as React.ReactElement<Record<string, unknown>>, { "aria-required": true }) : children}
      {hint && !err && <p style={sx("margin:4px 0 0;font-size:13px;color:#56617A")}>{t(hint)}</p>}
      {err && <p role="alert" style={sx("margin:4px 0 0;color:#A8340A;font-size:14px;font-weight:600")}>{t(err)}</p>}
    </div>
  );
}

const grid = sx("display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:16px");
const card = sx("background:#fff;border:1px solid #CBD5E1;padding:18px 18px 20px;margin-top:16px");
const small = sx("font-size:14px;color:#56617A");

/** Trạng thái của một nút lưu: đang gửi, lỗi, đã lưu. */
function useBusy() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  async function run(fn: () => Promise<unknown>, done = tr("Đã lưu.")) {
    setBusy(true);
    setErr("");
    setOk("");
    try {
      await fn();
      setOk(done);
      return true;
    } catch (e) {
      setErr(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, err, ok, run, setErr, setOk };
}

function Feedback({ err, ok }: { err: string; ok: string }) {
  const { t } = useT();
  if (err) return <div style={sx("margin-top:12px")}><Notice tone="error">{t(err)}</Notice></div>;
  if (ok) return <p role="status" style={sx("margin:10px 0 0;color:#00695E;font-weight:700")}>{t(ok)}</p>;
  return null;
}

/** Ngày + giờ theo giờ Việt Nam, trả ISO. */
function DateTime({ id, day, clock, onDay, onClock, disabled, bad }: { id: string; day: string; clock: string; onDay: (v: string) => void; onClock: (v: string) => void; disabled?: boolean; bad?: boolean }) {
  const { t } = useT();
  return (
    <div style={sx("display:flex;gap:8px")}>
      <input id={id} type="date" value={day} disabled={disabled} onChange={(e) => onDay(e.target.value)} style={{ ...inp(bad), flex: "1 1 60%" }} />
      <input aria-label={t("Giờ")} type="time" value={clock} disabled={disabled} onChange={(e) => onClock(e.target.value)} style={{ ...inp(bad), flex: "1 1 40%" }} />
    </div>
  );
}

export const lockedNote = (r: OrgRaceDetail) =>
  r.status === "RUNNING"
    ? tr("Giải đang chạy. Cự ly, tuyến đường và Start Wave đã khóa để bảo vệ dữ liệu thời gian. Dời giờ xuất phát cần ghi lý do.")
    : r.status === "FINISHED"
      ? tr("Giải đã kết thúc, cấu hình chỉ còn để xem.")
      : r.status === "CANCELLED"
        ? tr("Giải đã hủy, cấu hình chỉ còn để xem.")
        : "";

/* ---------- 1. Thông tin chung (API-16, API-18) ---------- */

type InfoState = Record<"tenGiai" | "moTa" | "dieuLeUrl" | "phienBanDieuLe" | "diaDiem" | "donViToChuc" | "thongTinLienHe" | "quyMo" | "hanKhieuNai" | "runD" | "runT" | "openD" | "openT" | "closeD" | "closeT", string> & { track: boolean };

function infoFrom(r?: OrgRaceDetail): InfoState {
  return {
    tenGiai: r?.tenGiai ?? "",
    moTa: r?.moTa ?? "",
    dieuLeUrl: r?.dieuLeUrl ?? "",
    phienBanDieuLe: r?.phienBanDieuLe ?? "1.0",
    diaDiem: r?.diaDiem ?? "",
    donViToChuc: r?.donViToChuc ?? "",
    thongTinLienHe: r?.thongTinLienHe ?? "",
    quyMo: r?.quyMoDuKien ? String(r.quyMoDuKien) : "",
    hanKhieuNai: String(r?.hanKhieuNai ?? 48),
    runD: isoToDay(r?.thoiGianToChuc), runT: isoToClock(r?.thoiGianToChuc) || "05:00",
    openD: isoToDay(r?.hanMoDangKy), openT: isoToClock(r?.hanMoDangKy) || "08:00",
    closeD: isoToDay(r?.hanDongDangKy), closeT: isoToClock(r?.hanDongDangKy) || "23:59",
    track: r?.choPhepTheoDoiTrucTiep ?? true,
  };
}

function checkInfo(f: InfoState) {
  const e: Partial<Record<keyof InfoState, string>> = {};
  const need = "Hãy điền mục này.";
  (["tenGiai", "donViToChuc", "diaDiem", "thongTinLienHe", "moTa", "phienBanDieuLe"] as const).forEach((k) => { if (!f[k].trim()) e[k] = need; });
  if (!/^https?:\/\/\S+\.\S+/.test(f.dieuLeUrl.trim())) e.dieuLeUrl = "Dán đường dẫn http(s) tới bản điều lệ.";
  if (!(Number(f.quyMo) >= 1)) e.quyMo = "Quy mô phải là số người, ít nhất 1.";
  if (!(Number(f.hanKhieuNai) >= 1)) e.hanKhieuNai = "Ít nhất 1 giờ.";
  if (!f.runD) e.runD = "Chọn ngày chạy.";
  if (!f.openD) e.openD = "Chọn ngày mở đăng ký.";
  if (!f.closeD) e.closeD = "Chọn ngày đóng đăng ký.";
  const run = vnToIso(f.runD, f.runT), open = vnToIso(f.openD, f.openT), close = vnToIso(f.closeD, f.closeT);
  if (open && close && open >= close) e.closeD = "Đóng đăng ký phải sau ngày mở.";
  if (close && run && close >= run) e.closeD = "Đóng đăng ký phải trước giờ chạy.";
  return e;
}

export function InfoSection({ race, onCreated }: { race?: OrgRaceDetail; onCreated?: (id: string) => void }) {
  const { t } = useT();
  const [f, setF] = useState<InfoState>(() => infoFrom(race));
  const [show, setShow] = useState(false);
  const [agree, setAgree] = useState(false);
  const b = useBusy();
  const refresh = useRefreshRace();
  const [src, setSrc] = useState(race);
  if (src !== race) {
    setSrc(race);
    if (race) setF(infoFrom(race));
  }
  const errs = checkInfo(f);
  const bad = (k: keyof InfoState) => (show ? errs[k] : undefined);
  const ro = !!race && ["FINISHED", "CANCELLED"].includes(race.status);
  // Hồ sơ đã duyệt thì máy chủ khóa thông tin chung (RACE_CONFIG_LOCKED); chỉ còn đổi được theo dõi trực tiếp.
  const locked = ro || (!!race && !["DRAFT", "PENDING"].includes(race.status));
  const set =(k: keyof InfoState) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShow(true);
    if (Object.keys(errs).length) {
      b.setErr("Còn mục chưa hợp lệ, xem chữ đỏ bên dưới từng ô.");
      return;
    }
    if (!race && !agree) {
      b.setErr("Bạn cần đồng ý với điều khoản để tạo giải.");
      return;
    }
    const body: RaceForm = {
      tenGiai: f.tenGiai.trim(), moTa: f.moTa.trim(), dieuLeUrl: f.dieuLeUrl.trim(), phienBanDieuLe: f.phienBanDieuLe.trim(),
      diaDiem: f.diaDiem.trim(), donViToChuc: f.donViToChuc.trim(), thongTinLienHe: f.thongTinLienHe.trim(), quyMoDuKien: Number(f.quyMo),
      hanKhieuNai: Number(f.hanKhieuNai), choPhepTheoDoiTrucTiep: f.track,
      thoiGianToChuc: vnToIso(f.runD, f.runT), hanMoDangKy: vnToIso(f.openD, f.openT), hanDongDangKy: vnToIso(f.closeD, f.closeT),
    };
    let newId = "";
    const ok = await b.run(async () => {
      if (race) await saveRace(race.maGiai, body);
      else newId = (await createRace(body, true)).maGiai;
    }, race ? t("Đã lưu thông tin giải.") : t("Đã tạo bản nháp."));
    if (ok) {
      refresh(race?.maGiai ?? newId);
      if (newId) onCreated?.(newId);
    }
  }

  return (
    <>
    <form onSubmit={submit} noValidate>
      {locked && !ro && <p style={small}>{t("Hồ sơ đã duyệt nên thông tin chung đã khóa. Bạn vẫn bật hoặc tắt được theo dõi trực tiếp.")}</p>}
      <div style={grid}>
        <Field req id="f-ten" label="Tên giải" err={bad("tenGiai")} full>
          <input id="f-ten" value={f.tenGiai} onChange={set("tenGiai")} disabled={locked} placeholder={t("Ví dụ: Phố Biển Xuân 2027")} style={inp(!!bad("tenGiai"))} />
        </Field>
        <Field req id="f-dv" label="Đơn vị tổ chức" err={bad("donViToChuc")}>
          <input id="f-dv" value={f.donViToChuc} onChange={set("donViToChuc")} disabled={locked} style={inp(!!bad("donViToChuc"))} />
        </Field>
        <Field req id="f-dd" label="Địa điểm" err={bad("diaDiem")}>
          <input id="f-dd" value={f.diaDiem} onChange={set("diaDiem")} disabled={locked} placeholder={t("Công viên Biển Đông, Đà Nẵng")} style={inp(!!bad("diaDiem"))} />
        </Field>
        <Field req id="f-run" label="Ngày và giờ chạy" err={bad("runD")}>
          <DateTime id="f-run" day={f.runD} clock={f.runT} disabled={locked} bad={!!bad("runD")} onDay={(v) => setF({ ...f, runD: v })} onClock={(v) => setF({ ...f, runT: v })} />
        </Field>
        <Field req id="f-qm" label="Quy mô dự kiến (người)" err={bad("quyMo")}>
          <input id="f-qm" inputMode="numeric" value={f.quyMo} onChange={set("quyMo")} disabled={locked} style={inp(!!bad("quyMo"))} />
        </Field>
        <Field req id="f-open" label="Mở đăng ký" err={bad("openD")}>
          <DateTime id="f-open" day={f.openD} clock={f.openT} disabled={locked} bad={!!bad("openD")} onDay={(v) => setF({ ...f, openD: v })} onClock={(v) => setF({ ...f, openT: v })} />
        </Field>
        <Field req id="f-close" label="Đóng đăng ký" err={bad("closeD")}>
          <DateTime id="f-close" day={f.closeD} clock={f.closeT} disabled={locked} bad={!!bad("closeD")} onDay={(v) => setF({ ...f, closeD: v })} onClock={(v) => setF({ ...f, closeT: v })} />
        </Field>
        <Field req id="f-lh" label="Thông tin liên hệ" hint="Email hoặc số điện thoại VĐV dùng để hỏi Ban tổ chức." err={bad("thongTinLienHe")}>
          <input id="f-lh" value={f.thongTinLienHe} onChange={set("thongTinLienHe")} disabled={locked} style={inp(!!bad("thongTinLienHe"))} />
        </Field>
        <Field req id="f-kn" label="Hạn khiếu nại (giờ sau khi công bố)" err={bad("hanKhieuNai")}>
          <input id="f-kn" inputMode="numeric" value={f.hanKhieuNai} onChange={set("hanKhieuNai")} disabled={locked} style={inp(!!bad("hanKhieuNai"))} />
        </Field>
        <Field req id="f-dl" label="Đường dẫn điều lệ giải" hint="Trang hoặc tệp PDF công khai, VĐV đọc trước khi đăng ký." err={bad("dieuLeUrl")}>
          <input id="f-dl" type="url" value={f.dieuLeUrl} onChange={set("dieuLeUrl")} disabled={locked} placeholder="https://" style={inp(!!bad("dieuLeUrl"))} />
        </Field>
        <Field req id="f-pb" label="Phiên bản điều lệ" err={bad("phienBanDieuLe")}>
          <input id="f-pb" value={f.phienBanDieuLe} onChange={set("phienBanDieuLe")} disabled={locked} style={inp(!!bad("phienBanDieuLe"))} />
        </Field>
        <Field req id="f-mt" label="Mô tả" err={bad("moTa")} full>
          <textarea id="f-mt" rows={4} value={f.moTa} onChange={set("moTa")} disabled={locked} style={area(!!bad("moTa"))} />
        </Field>
        <label style={sx("grid-column:1/-1;display:flex;gap:10px;align-items:flex-start;min-height:44px;cursor:pointer")}>
          <input type="checkbox" checked={f.track} disabled={ro} onChange={(e) => setF({ ...f, track: e.target.checked })} style={sx("width:20px;height:20px;margin-top:2px;accent-color:#0F1A36")} />
          <span>
            <span style={sx("font-weight:600")}>{t("Cho phép theo dõi trực tiếp")}</span>
            <span style={sx("display:block;font-size:14px;color:#56617A")}>{t("Người xem thấy VĐV qua từng trạm trong ngày chạy.")}</span>
          </span>
        </label>
      </div>
      {!race && <OrganizerTerms agree={agree} onAgree={setAgree} error={show && !agree} />}
      {!ro && (
        <div style={sx("display:flex;flex-wrap:wrap;gap:10px;margin-top:20px")}>
          <button type="submit" disabled={b.busy} style={btnO}>{t(b.busy ? "Đang lưu…" : race ? "Lưu thông tin" : "Tạo bản nháp và tiếp tục")}</button>
        </div>
      )}
      <Feedback err={b.err} ok={b.ok} />
    </form>
    {race && !ro && <PaymentAccount key={race.maGiai} race={race} />}
    </>
  );
}

function PaymentAccount({ race }: { race: OrgRaceDetail }) {
  const { t } = useT();
  const refresh = useRefreshRace();
  const b = useBusy();
  const current = race.taiKhoanNhanTien;
  const [bank, setBank] = useState(current?.tenNganHang ?? "");
  const [number, setNumber] = useState(current?.soTaiKhoan ?? "");
  const [confirmed, setConfirmed] = useState(false);
  const changed = bank.trim() !== current?.tenNganHang || number !== current?.soTaiKhoan;
  const valid = !!bank.trim() && /^[0-9]{1,34}$/.test(number);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (b.busy || !valid || !changed || !confirmed) return;
    const ok = await b.run(() => savePaymentAccount(race.maGiai, bank.trim(), number), t("Đã lưu tài khoản nhận tiền."));
    if (ok) {
      setConfirmed(false);
      refresh(race.maGiai);
    }
  }

  return (
    <section style={sx("margin-top:24px;padding-top:20px;border-top:1px solid #E2E8F0")}>
      <h3 style={sx("margin:0;font-size:17px;font-weight:800")}>{t("Tài khoản nhận chuyển khoản")}</h3>
      <p style={{ ...small, margin: "4px 0 12px" }}>
        {t("Cự ly có phí chỉ nhận đơn sau khi lưu tên ngân hàng và số tài khoản. Đổi thông tin sẽ gỡ QR cũ.")}
      </p>
      <form onSubmit={submit}>
        <div style={grid}>
          <Field id="payment-bank" label="Tên ngân hàng" req>
            <input required id="payment-bank" maxLength={120} value={bank} disabled={b.busy} autoComplete="off"
              onChange={(e) => { setBank(e.target.value); setConfirmed(false); b.setOk(""); }} style={inp()} />
          </Field>
          <Field id="payment-number" label="Số tài khoản" req>
            <input required id="payment-number" inputMode="numeric" pattern="[0-9]+" maxLength={34}
              value={number} disabled={b.busy} autoComplete="off"
              onChange={(e) => { setNumber(e.target.value.replace(/\s/g, "")); setConfirmed(false); b.setOk(""); }} style={inp()} />
          </Field>
        </div>
        {changed && (
          <>
            {number && !/^[0-9]{1,34}$/.test(number) && <Notice>{t("Số tài khoản chỉ gồm chữ số.")}</Notice>}
            <label style={sx("display:flex;gap:8px;align-items:flex-start;margin:16px 0")}>
              <input type="checkbox" checked={confirmed} disabled={!valid || b.busy} onChange={(e) => setConfirmed(e.target.checked)} />
              {t("Tôi xác nhận ngân hàng và số tài khoản nhận tiền của giải này là chính xác.")}
            </label>
            <button type="submit" disabled={!valid || !confirmed || b.busy} style={btnO}>{t("Lưu tài khoản nhận tiền")}</button>
          </>
        )}
        <Feedback err={b.err} ok={b.ok} />
      </form>
      {!changed && current && <PaymentQr race={race} />}
    </section>
  );
}

/** QR nhận tiền của chính BTC. SprintHub không thu hộ: VĐV chuyển thẳng cho BTC rồi tải biên lai để BTC đối soát. */
function PaymentQr({ race }: { race: OrgRaceDetail }) {
  const { t } = useT();
  const b = useBusy();
  const refresh = useRefreshRace();
  const [draft, setDraft] = useState<{ file: File; url: string } | null>(null);
  const [ready, setReady] = useState(false);
  const [checked, setChecked] = useState(false);
  useEffect(() => () => { if (draft) URL.revokeObjectURL(draft.url); }, [draft]);

  function pick(file?: File) {
    setDraft(null);
    setReady(false);
    setChecked(false);
    b.setErr("");
    b.setOk("");
    if (!file) return;
    if (file.size > 1024 * 1024) return b.setErr(t("Ảnh QR tối đa 1 MB."));
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type))
      return b.setErr(t("Chọn ảnh QR PNG, JPEG hoặc WebP đọc được."));
    setDraft({ file, url: URL.createObjectURL(file) });
  }
  async function save() {
    if (!draft || !ready || !checked || b.busy) return;
    if (await b.run(() => uploadPaymentQr(race.maGiai, draft.file), t("Đã lưu mã QR nhận tiền."))) {
      setDraft(null);
      refresh(race.maGiai);
    }
  }
  async function remove() {
    if (await b.run(() => removePaymentQr(race.maGiai), t("Đã gỡ mã QR."))) refresh(race.maGiai);
  }
  return (
    <section style={sx("margin-top:24px;padding-top:20px;border-top:1px solid #E2E8F0")}>
      <h3 style={sx("margin:0;font-size:17px;font-weight:800")}>{t("Mã QR nhận tiền của Ban tổ chức")}</h3>
      <p style={{ ...small, margin: "4px 0 12px", maxWidth: "62ch" }}>
        {t("QR là tùy chọn. Chỉ tải mã dẫn tới tài khoản đã lưu. Dùng ảnh tĩnh PNG, JPEG hoặc WebP tối đa 1 MB và 12 triệu điểm ảnh.")}
      </p>
      <div style={sx("display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start")}>
        {draft ? (
          <Image key={draft.url} unoptimized loading="eager" src={draft.url} alt={t("Xem trước QR mới")} width={220} height={220}
            style={sx("object-fit:contain;max-width:100%")}
            onLoad={() => setReady(true)}
            onError={() => { setReady(false); b.setErr(t("Chọn ảnh QR PNG, JPEG hoặc WebP đọc được.")); }} />
        ) : race.maQRThanhToan && <Image unoptimized src={race.maQRThanhToan} alt={t("Mã QR nhận tiền")} width={160} height={160} style={sx("object-fit:contain;background:#fff;border:1px solid #CBD5E1;border-radius:6px")} />}
        <div style={sx("display:flex;flex-wrap:wrap;gap:10px")}>
          <label style={{ ...btnL, position: "relative" }}>
            {t(race.maQRThanhToan ? "Đổi ảnh QR" : "Tải ảnh QR")}
            <input type="file" accept="image/png,image/jpeg,image/webp" disabled={b.busy} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} style={sx("position:absolute;inset:0;opacity:0;cursor:pointer")} />
          </label>
          {!draft && race.maQRThanhToan && <button type="button" onClick={remove} disabled={b.busy} style={btnD}>{t("Gỡ mã QR")}</button>}
        </div>
      </div>
      {draft && (
        <div style={sx("margin-top:12px")}>
          <label style={sx("display:flex;align-items:flex-start;gap:8px;max-width:62ch")}>
            <input type="checkbox" checked={checked} disabled={!ready || b.busy} onChange={(e) => setChecked(e.target.checked)} />
            {t("Tôi đã quét thử QR và kiểm tra tên người nhận, ngân hàng và số tài khoản của giải này.")}
          </label>
          <div style={sx("display:flex;flex-wrap:wrap;gap:10px;margin-top:12px")}>
            <button type="button" disabled={!ready || !checked || b.busy} onClick={save} style={btnO}>{t("Lưu QR nhận tiền")}</button>
            <button type="button" disabled={b.busy} onClick={() => pick()} style={btnL}>{t("Bỏ ảnh đã chọn")}</button>
          </div>
        </div>
      )}
      <Feedback err={b.err} ok={b.ok} />
    </section>
  );
}

/* ---------- 2. Cự ly và nhóm tuổi (API-22..26) ---------- */

type DistDraft = { ten: string; km: string; fee: string; cap: string; age: string; prefix: string; from: string; to: string };
const distFrom = (d?: Distance): DistDraft => ({
  ten: d?.tenCuLy ?? "", km: d ? String(Number(d.chieuDaiKm)) : "", fee: d ? String(Number(d.lePhi)) : "", cap: d?.sucChua ? String(d.sucChua) : "",
  age: d?.tuoiToiThieu != null ? String(d.tuoiToiThieu) : "16", prefix: d?.tienToBib ?? "", from: d ? String(d.bibTu) : "", to: d ? String(d.bibDen) : "",
});

function checkDist(x: DistDraft) {
  if (!x.ten.trim()) return "Đặt tên cự ly, ví dụ 21K.";
  if (!(Number(x.km) > 0)) return "Chiều dài phải lớn hơn 0 km.";
  if (!/^\d+(\.\d{1,4})?$/.test(x.km.trim())) return "Chiều dài tối đa 4 chữ số thập phân, dùng dấu chấm.";
  if (!/^\d+$/.test(x.fee.trim())) return "Lệ phí là số đồng, không có dấu chấm.";
  if (!(Number(x.cap) >= 1)) return "Sức chứa ít nhất 1 người.";
  if (!/^\d+$/.test(x.age.trim())) return "Tuổi tối thiểu là số nguyên.";
  // Nhóm tuổi mặc định chạy tới 99 tuổi, nên tuổi tối thiểu phải nhỏ hơn 99.
  if (Number(x.age) > 98) return "Tuổi tối thiểu phải từ 0 đến 98.";
  if ((x.from || x.to) && !(Number(x.from) >= 1 && Number(x.to) >= Number(x.from))) return "Dải BIB: số đầu ít nhất 1 và nhỏ hơn số cuối.";
  return "";
}

export function DistanceSection({ race }: { race: OrgRaceDetail }) {
  const { t } = useT();
  const list = sortDistances(activeDistances(race.cuLy));
  const [adding, setAdding] = useState(list.length === 0);
  const editable = canEditCore(race.status);
  return (
    <div>
      {list.length === 0 && !adding && <p style={small}>{t("Chưa có cự ly nào.")}</p>}
      {list.map((d) => <DistanceCard key={d.maCuLy} race={race} d={d} editable={editable} />)}
      {editable && (adding ? (
        <DistanceCard race={race} editable onDone={() => setAdding(false)} />
      ) : (
        <button type="button" onClick={() => setAdding(true)} style={{ ...btnL, marginTop: 16, borderStyle: "dashed" }}>+ {t("Thêm cự ly")}</button>
      ))}
    </div>
  );
}

function DistanceCard({ race, d, editable, onDone }: { race: OrgRaceDetail; d?: Distance; editable: boolean; onDone?: () => void }) {
  const { t } = useT();
  const [x, setX] = useState(() => distFrom(d));
  const [ask, setAsk] = useState(false);
  const b = useBusy();
  const refresh = useRefreshRace();
  const [src, setSrc] = useState(d);
  if (src !== d) {
    setSrc(d);
    if (d) setX(distFrom(d));
  }
  const k = d?.maCuLy ?? "new";
  const set = (key: keyof DistDraft) => (e: React.ChangeEvent<HTMLInputElement>) => setX({ ...x, [key]: e.target.value });

  async function save() {
    const msg = checkDist(x);
    if (msg) return b.setErr(msg);
    const body = {
      tenCuLy: x.ten.trim(), chieuDaiKm: Number(x.km), lePhi: Number(x.fee), sucChua: Number(x.cap), tuoiToiThieu: Number(x.age),
      ...(x.prefix.trim() ? { tienToBib: x.prefix.trim() } : {}),
      ...(x.from && x.to ? { bibTu: Number(x.from), bibDen: Number(x.to) } : {}),
    };
    const ok = await b.run(async () => {
      if (d) await editDistance(d.maCuLy, body);
      else {
        const made = await addDistance(race.maGiai, body);
        // Cự ly mới có sẵn bộ nhóm tuổi mặc định để không phải nhập tay.
        await saveAgeGroups(made.maCuLy, defaultAgeGroups(body.tuoiToiThieu)).catch(() => undefined);
      }
    }, d ? t("Đã lưu cự ly.") : t("Đã thêm cự ly."));
    if (ok) {
      refresh(race.maGiai);
      onDone?.();
    }
  }
  async function remove() {
    if (!d) return;
    const ok = await b.run(() => deleteDistance(d.maCuLy), t("Đã xóa cự ly."));
    if (ok) refresh(race.maGiai);
  }

  return (
    <section aria-label={d ? t("Cự ly {ten}", { ten: d.tenCuLy }) : t("Cự ly mới")} style={card}>
      <div style={sx("display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px")}>
        <h3 style={sx("margin:0;font-size:19px;font-weight:800")}>{d ? d.tenCuLy : t("Cự ly mới")}</h3>
        {d && <span style={small}>{fmtMoney(d.lePhi)} · BIB {d.tienToBib ?? ""}{d.bibTu}–{d.tienToBib ?? ""}{d.bibDen}</span>}
      </div>
      <div style={sx("display:grid;grid-template-columns:repeat(auto-fit,minmax(min(140px,100%),1fr));gap:12px")}>
        <Field req id={`ten-${k}`} label="Tên"><input id={`ten-${k}`} value={x.ten} disabled={!editable} onChange={set("ten")} placeholder="21K" style={inp()} /></Field>
        <Field req id={`km-${k}`} label="Chiều dài (km)"><input id={`km-${k}`} inputMode="decimal" value={x.km} disabled={!editable} onChange={set("km")} style={inp()} /></Field>
        <Field req id={`cap-${k}`} label="Sức chứa"><input id={`cap-${k}`} inputMode="numeric" value={x.cap} disabled={!editable} onChange={set("cap")} style={inp()} /></Field>
        <Field req id={`age-${k}`} label="Tuổi tối thiểu"><input id={`age-${k}`} inputMode="numeric" value={x.age} disabled={!editable} onChange={set("age")} style={inp()} /></Field>
        <Field req id={`fee-${k}`} label="Lệ phí (đồng)"><input id={`fee-${k}`} inputMode="numeric" value={x.fee} disabled={!editable} onChange={set("fee")} placeholder="450000" style={inp()} /></Field>
        <Field id={`pre-${k}`} label="Tiền tố BIB"><input id={`pre-${k}`} value={x.prefix} disabled={!editable} onChange={set("prefix")} placeholder="H" style={inp()} /></Field>
        <Field id={`from-${k}`} label="BIB từ"><input id={`from-${k}`} inputMode="numeric" value={x.from} disabled={!editable} onChange={set("from")} placeholder="1" style={inp()} /></Field>
        <Field id={`to-${k}`} label="BIB đến"><input id={`to-${k}`} inputMode="numeric" value={x.to} disabled={!editable} onChange={set("to")} placeholder="9999" style={inp()} /></Field>
      </div>
      {editable && (
        <div style={sx("display:flex;flex-wrap:wrap;gap:8px;margin-top:14px")}>
          <button type="button" onClick={save} disabled={b.busy} style={btnN}>{t(b.busy ? "Đang lưu…" : d ? "Lưu cự ly" : "Thêm cự ly")}</button>
          {!d && <button type="button" onClick={onDone} style={btnL}>{t("Bỏ")}</button>}
          {d && !ask && <button type="button" onClick={() => setAsk(true)} style={btnD}>{t("Xóa cự ly")}</button>}
          {d && ask && (
            <span style={sx("display:inline-flex;flex-wrap:wrap;align-items:center;gap:8px")}>
              <span style={sx("font-weight:600;color:#A8340A")}>{t("Xóa {ten}? Cự ly đã có người đăng ký sẽ không xóa được.", { ten: d.tenCuLy })}</span>
              <button type="button" onClick={remove} style={btnD}>{t("Xóa")}</button>
              <button type="button" onClick={() => setAsk(false)} style={btnL}>{t("Không")}</button>
            </span>
          )}
        </div>
      )}
      <Feedback err={b.err} ok={b.ok} />
      {d && <AgeGroups race={race} d={d} editable={editable} />}
    </section>
  );
}

type AgeRow = AgeForm & { key: string };
const ageFrom = (d: Distance): AgeRow[] =>
  d.nhomTuoi
    .filter((g) => g.genderCategory === "MALE" || g.genderCategory === "FEMALE")
    .sort((a, b) => (a.genderCategory! < b.genderCategory! ? 1 : a.genderCategory! > b.genderCategory! ? -1 : a.minAge - b.minAge))
    .map((g) => ({ key: g.id, maNhomTuoi: g.id, tenNhom: g.label, gioiTinhPhanHang: g.genderCategory as "MALE" | "FEMALE", tuoiMin: g.minAge, tuoiMax: g.maxAge }));

function checkAges(rows: AgeRow[], minAge: number) {
  for (const g of ["MALE", "FEMALE"] as const) {
    const list = rows.filter((r) => r.gioiTinhPhanHang === g).sort((a, b) => a.tuoiMin - b.tuoiMin);
    if (!list.length) continue;
    const who = tr(g === "MALE" ? "Nam" : "Nữ");
    if (list[0].tuoiMin !== minAge) return tr("{gioi}: nhóm đầu tiên phải bắt đầu từ {n} tuổi (tuổi tối thiểu của cự ly).", { gioi: who, n: minAge });
    for (let i = 0; i < list.length; i++) {
      if (list[i].tuoiMax < list[i].tuoiMin) return tr("{gioi}: nhóm \"{ten}\" có tuổi đến nhỏ hơn tuổi từ.", { gioi: who, ten: list[i].tenNhom });
      if (i && list[i].tuoiMin !== list[i - 1].tuoiMax + 1) return tr("{gioi}: các nhóm phải liền nhau, nhóm sau bắt đầu ngay sau tuổi cuối của nhóm trước.", { gioi: who });
    }
  }
  if (rows.some((r) => !r.tenNhom.trim())) return "Đặt tên cho mọi nhóm tuổi.";
  return "";
}

function AgeGroups({ race, d, editable }: { race: OrgRaceDetail; d: Distance; editable: boolean }) {
  const { t } = useT();
  const [rows, setRows] = useState<AgeRow[]>(() => ageFrom(d));
  const [open, setOpen] = useState(false);
  const b = useBusy();
  const refresh = useRefreshRace();
  const [src, setSrc] = useState(d);
  if (src !== d) {
    setSrc(d);
    setRows(ageFrom(d));
  }
  const minAge = d.tuoiToiThieu ?? 0;
  const upd = (key: string, patch: Partial<AgeRow>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  async function save() {
    const msg = checkAges(rows, minAge);
    if (msg) return b.setErr(msg);
    const ok = await b.run(() => saveAgeGroups(d.maCuLy, rows.map((r) => ({ maNhomTuoi: r.maNhomTuoi, tenNhom: r.tenNhom, gioiTinhPhanHang: r.gioiTinhPhanHang, tuoiMin: r.tuoiMin, tuoiMax: r.tuoiMax }))), t("Đã lưu nhóm tuổi."));
    if (ok) refresh(race.maGiai);
  }

  return (
    <div style={sx("margin-top:18px;border-top:1px solid #EEF2F7;padding-top:12px")}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} style={sx("display:flex;align-items:center;gap:8px;min-height:44px;padding:0;background:none;border:none;font:inherit;font-weight:700;color:#0F1A36;cursor:pointer")}>
        <span aria-hidden="true">{open ? "▾" : "▸"}</span> {t("Nhóm tuổi xếp hạng")} ({d.nhomTuoi.length})
      </button>
      {!open && d.nhomTuoi.length > 0 && <p style={{ ...small, margin: 0 }}>{rows.map((r) => r.tenNhom).join(" · ")}</p>}
      {open && (
        <div>
          <div style={sx("overflow-x:auto")}>
            <table style={sx("width:100%;min-width:520px;border-collapse:collapse;font-size:14px")}>
              <thead>
                <tr style={sx("text-align:left;color:#56617A")}>
                  <th style={sx("padding:6px 8px 6px 0;font-weight:600")}>{t("Tên nhóm")}</th><th style={sx("padding:6px 8px;font-weight:600")}>{t("Giới")}</th>
                  <th style={sx("padding:6px 8px;font-weight:600")}>{t("Từ tuổi")}</th><th style={sx("padding:6px 8px;font-weight:600")}>{t("Đến tuổi")}</th><th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} style={sx("border-top:1px solid #EEF2F7")}>
                    <td style={sx("padding:6px 8px 6px 0")}><input aria-label={t("Tên nhóm")} value={r.tenNhom} disabled={!editable} onChange={(e) => upd(r.key, { tenNhom: e.target.value })} style={inp()} /></td>
                    <td style={sx("padding:6px 8px;width:110px")}>
                      <select aria-label={t("Giới")} value={r.gioiTinhPhanHang} disabled={!editable} onChange={(e) => upd(r.key, { gioiTinhPhanHang: e.target.value as "MALE" | "FEMALE" })} style={inp()}>
                        <option value="MALE">{t("Nam")}</option><option value="FEMALE">{t("Nữ")}</option>
                      </select>
                    </td>
                    <td style={sx("padding:6px 8px;width:96px")}><input aria-label={t("Từ tuổi")} inputMode="numeric" value={r.tuoiMin} disabled={!editable} onChange={(e) => upd(r.key, { tuoiMin: Number(e.target.value) || 0 })} style={inp()} /></td>
                    <td style={sx("padding:6px 8px;width:96px")}><input aria-label={t("Đến tuổi")} inputMode="numeric" value={r.tuoiMax} disabled={!editable} onChange={(e) => upd(r.key, { tuoiMax: Number(e.target.value) || 0 })} style={inp()} /></td>
                    <td style={sx("padding:6px 0;width:60px;text-align:right")}>
                      {editable && <button type="button" aria-label={t("Xóa nhóm {ten}", { ten: r.tenNhom })} onClick={() => setRows(rows.filter((x) => x.key !== r.key))} style={sx("min-width:44px;min-height:44px;background:none;border:none;color:#A8340A;font-size:20px;cursor:pointer")}>×</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {editable && (
            <div style={sx("display:flex;flex-wrap:wrap;gap:8px;margin-top:10px")}>
              <button type="button" onClick={() => {
                const last = [...rows].sort((a, b) => b.tuoiMax - a.tuoiMax)[0];
                const from = last ? Math.min(last.tuoiMax + 1, 99) : minAge;
                setRows([...rows, { key: `n${Date.now()}`, tenNhom: "", gioiTinhPhanHang: "MALE", tuoiMin: from, tuoiMax: 99 }]);
              }} style={btnL}>+ {t("Thêm nhóm")}</button>
              <button type="button" onClick={() => setRows(defaultAgeGroups(minAge).map((r, i) => ({ ...r, key: `d${i}` })))} style={btnL}>{t("Dùng bộ mặc định")}</button>
              <button type="button" onClick={save} disabled={b.busy} style={btnN}>{t(b.busy ? "Đang lưu…" : "Lưu nhóm tuổi")}</button>
            </div>
          )}
          <p style={{ ...small, marginTop: 8 }}>{t("Nhóm của mỗi giới bắt đầu từ tuổi tối thiểu ({n}) và nối liền nhau. Nhóm đã có VĐV thì không đổi được.", { n: minAge })}</p>
          <Feedback err={b.err} ok={b.ok} />
        </div>
      )}
    </div>
  );
}

/* ---------- 3. Tuyến đường và trạm (API-27..29) ---------- */

type Stop = { key: string; id?: string; ten: string; loai: "START" | "CP" | "FINISH"; km: string; cot: string; lat?: number | null; lng?: number | null };
const stopsFrom = (d: Distance): Stop[] =>
  [...d.tram].sort((a, b) => a.sequenceOrder - b.sequenceOrder).map((c) => ({
    key: c.id, id: c.id, ten: c.name ?? "", loai: (c.checkpointType === "CHECKPOINT" ? "CP" : c.checkpointType) as Stop["loai"],
    km: String(Number(c.cumulativeDistanceKm)), cot: c.gioiHanCotPhut ? String(c.gioiHanCotPhut) : "", lat: c.latitude, lng: c.longitude,
  }));
const freshStops = (km: number): Stop[] => [
  { key: "s", ten: tr("Xuất phát"), loai: "START", km: "0", cot: "" },
  { key: "f", ten: tr("Về đích"), loai: "FINISH", km: String(km), cot: "" },
];

function DistTabs({ list, pick, on }: { list: Distance[]; pick: (i: number) => void; on: number }) {
  const { t } = useT();
  return (
    <div role="tablist" aria-label={t("Chọn cự ly")} style={sx("display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px")}>
      {list.map((d, i) => (
        <button key={d.maCuLy} role="tab" type="button" aria-selected={i === on} onClick={() => pick(i)}
          style={sx(`min-height:44px;min-width:64px;padding:0 16px;background:${i === on ? "#0F1A36" : "#fff"};color:${i === on ? "#fff" : "#0F1A36"};border:1.5px solid #0F1A36;border-radius:0;font:inherit;font-weight:700;cursor:pointer`)}>
          {d.tenCuLy}
        </button>
      ))}
    </div>
  );
}

export function RouteSection({ race }: { race: OrgRaceDetail }) {
  const { t } = useT();
  const list = sortDistances(activeDistances(race.cuLy));
  const [on, setOn] = useState(0);
  if (!list.length) return <p style={small}>{t("Thêm cự ly trước, rồi quay lại vẽ tuyến đường.")}</p>;
  const d = list[Math.min(on, list.length - 1)];
  return (
    <div>
      <DistTabs list={list} on={Math.min(on, list.length - 1)} pick={setOn} />
      <RouteEditor key={d.maCuLy} race={race} d={d} />
    </div>
  );
}

function RouteEditor({ race, d }: { race: OrgRaceDetail; d: Distance }) {
  const { t } = useT();
  const km = Number(d.chieuDaiKm);
  const [stops, setStops] = useState<Stop[]>(() => (d.tram.length ? stopsFrom(d) : freshStops(km)));
  const [file, setFile] = useState<File | null>(null);
  const b = useBusy();
  const refresh = useRefreshRace();
  const editable = canEditCore(race.status);
  const saved = useMemo(() => routeForm(readRoute(gpxFromDataUrl(d.tepGPX))), [d.tepGPX]);
  const [way, setWay] = useState(saved);
  // Chạy tự do không có tệp tuyến: chỉ cần tọa độ nơi xuất phát.
  const [spot, setSpot] = useState<{ lat: number; lon: number; label: string } | null>(null);
  const free = way.mode === "free";
  const [src, setSrc] = useState(d);
  if (src !== d) {
    setSrc(d);
    if (d.tram.length) setStops(stopsFrom(d));
    setWay(saved);
  }
  const upd = (key: string, patch: Partial<Stop>) => setStops(stops.map((s) => (s.key === key ? { ...s, ...patch } : s)));

  /** Tệp xuất từ SprintHub đã có mô tả tuyến thì điền sẵn. */
  async function pickFile(f: File | null) {
    setFile(f);
    const info = f && readRoute(await f.text());
    if (info) setWay(routeForm(info));
  }

  function check() {
    if (stops.length < 2) return "Cần ít nhất trạm xuất phát và về đích.";
    if (stops[0].loai !== "START" || Number(stops[0].km) !== 0) return "Trạm đầu tiên là Xuất phát, ở km 0.";
    if (stops[stops.length - 1].loai !== "FINISH" || Number(stops[stops.length - 1].km) !== km) return t("Trạm cuối là Về đích, ở đúng km {km}.", { km });
    for (let i = 1; i < stops.length; i++) if (!(Number(stops[i].km) > Number(stops[i - 1].km))) return "Km của các trạm phải tăng dần.";
    if (stops.some((s) => !s.ten.trim())) return "Đặt tên cho mọi trạm.";
    if (stops.some((s) => !(Number(s.cot) >= 1))) return "Điền giờ cắt (COT) cho mọi trạm, kể cả Xuất phát: số phút từ lúc súng nổ, ít nhất 1.";
    return "";
  }

  async function save() {
    const msg = check();
    if (msg) return b.setErr(msg);
    const form = (s: Stop, i: number): StationForm => ({
      ...(s.id ? { maTram: s.id } : {}), tenTram: s.ten.trim(), thuTuTram: i + 1, loaiTram: s.loai, khoangCachCongDonKm: Number(s.km), gioiHanCotPhut: Number(s.cot),
    });
    const needFile = !d.tram.length || stops.some((s) => !s.id);
    const point = free && !file ? spot : null;
    if (free && !file && !spot && !d.tepGPX) return b.setErr("Tìm vị trí nơi xuất phát trước khi lưu.");
    if (!free && (!way.start.trim() || !way.finish.trim())) return b.setErr("Điền nơi xuất phát và đích đến của tuyến.");
    if (!free && saved.mode === "free" && !file) return b.setErr("Chọn tệp GPX của tuyến trước khi lưu.");
    // Mô tả tuyến nằm trong tệp GPX nên đổi mô tả cũng phải gửi lại tệp.
    const changed = JSON.stringify(way) !== JSON.stringify(saved);
    if (!free && needFile && !file) return b.setErr(d.tram.length ? "Thêm trạm mới cần tải lại tệp GPX của tuyến." : "Chọn tệp GPX của tuyến trước khi lưu.");
    const ok = await b.run(async () => {
      const text = point ? freeGpx(point) : await gpxText(file, d.tepGPX);
      const track = gpxTrack(text);
      if (file && track.pts.length < 2) throw new Error(t("Tệp GPX cần ít nhất 2 điểm (trkpt hoặc rtept)."));
      // Tọa độ từng trạm lấy theo vị trí km trên tuyến GPX; giữ tọa độ cũ nếu không đọc được tệp.
      const where = (s: Stop) => (track.pts.length >= 2 ? stationAt(track, Number(s.km), km) : { viDo: s.lat ?? 0, kinhDo: s.lng ?? 0 });
      if ((file || point || changed || needFile) && track.pts.length >= 2) {
        const out = writeRoute(text, { ...way, via: free ? [] : parseVia(way.via) });
        await saveRoute(d.maCuLy, new File([out], file?.name ?? "tuyen.gpx", { type: "application/gpx+xml" }), stops.map((s, i) => ({ ...form(s, i), ...where(s) })));
      }
      else {
        const keep = new Set(stops.map((s) => s.id));
        for (const old of d.tram) if (!keep.has(old.id)) await deleteStation(old.id);
        for (const [i, s] of stops.entries()) await editStation(s.id!, { ...form(s, i), ...where(s) });
      }
    }, t("Đã lưu tuyến đường."));
    if (ok) {
      setFile(null);
      setSpot(null);
      refresh(race.maGiai);
    }
  }

  return (
    <div style={card}>
      <div style={sx("display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px")}>
        <div>
          <h3 style={sx("margin:0;font-size:19px;font-weight:800")}>{t("Tuyến {ten}", { ten: d.tenCuLy })}</h3>
          <p style={{ ...small, margin: "2px 0 0" }}>{t(d.tepGPX ? "Đã có tệp GPX." : "Chưa có tệp GPX.")} {t("Dài {km} km.", { km })}</p>
        </div>
        {editable && !free && (
          <label style={{ ...btnL, position: "relative" }}>
            {file ? file.name : t(d.tepGPX ? "Thay tệp GPX" : "Chọn tệp GPX")}
            <input type="file" accept=".gpx,application/gpx+xml" onChange={(e) => pickFile(e.target.files?.[0] ?? null)} style={sx("position:absolute;inset:0;opacity:0;cursor:pointer")} />
          </label>
        )}
      </div>
      <WayFields way={way} set={setWay} editable={editable} km={km} spot={spot} setSpot={setSpot} gpx={() => gpxText(file, d.tepGPX)} hasGpx={!!file || !!d.tepGPX} />
      <h4 style={sx("margin:20px 0 0;font-size:16px;font-weight:700")}>{t("Trạm bấm giờ")}</h4>
      <ol style={sx("list-style:none;margin:8px 0 0;padding:0")}>
        {stops.map((s, i) => {
          const fixed = s.loai !== "CP";
          return (
            <li key={s.key} style={sx("display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:6px 0;border-top:1px solid #EEF2F7")}>
              <span aria-hidden="true" style={sx(`flex:none;width:24px;height:24px;display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;background:${fixed ? "#0F1A36" : "#FF5A1F"};color:${fixed ? "#fff" : "#0F1A36"}`)}>{s.loai === "START" ? "S" : s.loai === "FINISH" ? "F" : i}</span>
              <input aria-label={t("Tên trạm {n}", { n: i + 1 })} value={s.ten} disabled={!editable} onChange={(e) => upd(s.key, { ten: e.target.value })} style={{ ...inp(), flex: "1 1 150px", width: "auto", minWidth: 0 }} />
              <label style={sx("flex:1 1 100px;display:flex;align-items:center;gap:4px")}>
                <input aria-label={t("Km của {ten}", { ten: s.ten })} inputMode="decimal" value={s.km} disabled={!editable || fixed} onChange={(e) => upd(s.key, { km: e.target.value })} style={inp()} />
                <span style={small}>km</span>
              </label>
              <label style={sx("flex:1 1 110px;display:flex;align-items:center;gap:4px")}>
                <input aria-label={t("COT của {ten} (phút)", { ten: s.ten })} inputMode="numeric" value={s.cot} disabled={!editable} onChange={(e) => upd(s.key, { cot: e.target.value })} placeholder="COT" style={inp()} />
                <span style={small}>{t("phút")}</span>
              </label>
              {editable && !fixed ? (
                <button type="button" aria-label={t("Xóa {ten}", { ten: s.ten })} onClick={() => setStops(stops.filter((x) => x.key !== s.key))} style={sx("min-width:44px;min-height:44px;background:none;border:none;color:#A8340A;font-size:20px;cursor:pointer")}>×</button>
              ) : <span style={sx("width:44px")} />}
            </li>
          );
        })}
      </ol>
      {editable && (
        <div style={sx("display:flex;flex-wrap:wrap;gap:8px;margin-top:12px")}>
          <button type="button" onClick={() => {
            const n = stops.filter((s) => s.loai === "CP").length + 1;
            const prev = Number(stops[stops.length - 2]?.km ?? 0);
            const mid = Math.round(((prev + km) / 2) * 10) / 10;
            setStops([...stops.slice(0, -1), { key: `c${Date.now()}`, ten: `CP${n}`, loai: "CP", km: String(mid), cot: "" }, stops[stops.length - 1]]);
          }} style={btnL}>+ {t("Thêm trạm")}</button>
          <button type="button" onClick={save} disabled={b.busy} style={btnN}>{t(b.busy ? "Đang lưu…" : "Lưu tuyến đường")}</button>
        </div>
      )}
      <p style={{ ...small, marginTop: 8 }}>{t("COT là số phút tối đa từ lúc xuất phát tới trạm. Trạm mới cần tải lại tệp GPX để hệ thống tính tọa độ.")}</p>
      <Feedback err={b.err} ok={b.ok} />
    </div>
  );
}

/** Mô tả tuyến khi đang sửa: danh sách đường là văn bản, mỗi dòng một đường. */
type WayForm = Omit<RouteInfo, "via"> & { via: string };
const routeForm = (r: RouteInfo | null): WayForm => ({ ...NO_ROUTE, ...r, via: viaText(r?.via ?? []) });

/** Loại tuyến, nơi xuất phát, các đường đi qua và đích đến; VĐV đọc phần này ở trang giải. */
function WayFields({ way, set, editable, km, spot, setSpot, gpx, hasGpx }: {
  way: WayForm; set: (w: WayForm) => void; editable: boolean; km: number;
  spot: { lat: number; lon: number; label: string } | null; setSpot: (s: { lat: number; lon: number; label: string } | null) => void;
  gpx: () => Promise<string>; hasGpx: boolean;
}) {
  const { t } = useT();
  const id = useId();
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const free = way.mode === "free";
  const up = (patch: Partial<WayForm>) => set({ ...way, ...patch });

  async function suggest() {
    setErr("");
    setBusy(t("Đang đọc tệp GPX…"));
    try {
      const track = gpxTrack(await gpx());
      if (track.pts.length < 2) throw new Error();
      const r = await streetsAlong(track, km, (a, b) => setBusy(t("Đang tra tên đường {a}/{b}…", { a: a + 1, b })));
      up({ start: way.start || r.start, finish: way.finish || r.finish, via: viaText(r.via) });
    } catch {
      setErr(t("Chưa tra được tên đường. Thử lại sau ít phút hoặc tự nhập."));
    } finally {
      setBusy("");
    }
  }
  async function locate() {
    setErr("");
    setBusy(t("Đang tìm vị trí…"));
    try {
      const p = await findPlace(way.start);
      setSpot(p);
      if (!p) setErr(t("Không tìm thấy địa điểm này. Ghi rõ hơn, ví dụ thêm quận và tỉnh, thành."));
    } catch {
      setErr(t("Chưa tìm được vị trí. Hãy thử lại sau ít phút."));
    } finally {
      setBusy("");
    }
  }

  return (
    <fieldset disabled={!editable} style={sx("border:none;margin:16px 0 0;padding:14px 0 0;border-top:1px solid #EEF2F7;min-width:0")}>
      <legend className="sr-only">{t("Mô tả tuyến")}</legend>
      <div role="radiogroup" aria-label={t("Loại tuyến")} style={sx("display:flex;flex-wrap:wrap;gap:8px 24px;margin-bottom:12px")}>
        {([["course", "Theo tuyến cố định"], ["free", "Chạy tự do, đủ số km"]] as const).map(([k, l]) => (
          <label key={k} style={sx("display:flex;align-items:center;gap:8px;min-height:44px;font-weight:600;cursor:pointer")}>
            <input type="radio" name={id} checked={way.mode === k} onChange={() => up({ mode: k })} style={sx("width:20px;height:20px;accent-color:#0F1A36")} />
            {t(l)}
          </label>
        ))}
      </div>
      <div style={sx("display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:14px 16px")}>
        <div>
          <label data-req htmlFor={`${id}a`} style={lbl}>{t("Nơi xuất phát")}</label>
          <input id={`${id}a`} value={way.start} onChange={(e) => { up({ start: e.target.value }); setSpot(null); }} placeholder={t("Ví dụ: Công viên Tao Đàn, Quận 1, TP. Hồ Chí Minh")} style={inp()} />
        </div>
        <div>
          <label data-req={!free || undefined} htmlFor={`${id}b`} style={lbl}>{t("Đích đến")}</label>
          <input id={`${id}b`} value={way.finish} onChange={(e) => up({ finish: e.target.value })} placeholder={t("Tên địa điểm và quận, tỉnh, thành")} style={inp()} />
        </div>
        {free ? (
          <div style={sx("grid-column:1/-1")}>
            <label htmlFor={`${id}c`} style={lbl}>{t("Quy định chạy tự do")}</label>
            <textarea id={`${id}c`} rows={3} value={way.note} onChange={(e) => up({ note: e.target.value })} placeholder={t("Ví dụ: hoàn thành trong 24 giờ, qua thảm Start và Finish tại sân vận động.")} style={area()} />
          </div>
        ) : (
          <div style={sx("grid-column:1/-1")}>
            <label htmlFor={`${id}c`} style={lbl}>{t("Các đường, địa điểm đi qua")}</label>
            <textarea id={`${id}c`} rows={5} value={way.via} onChange={(e) => up({ via: e.target.value })} placeholder={"Điện Biên Phủ\n2.5 km: Cách Mạng Tháng Tám"} style={area()} />
            <p style={{ ...small, margin: "4px 0 0" }}>{t("Mỗi dòng một đường, theo thứ tự chạy. Có thể ghi km ở đầu dòng.")}</p>
          </div>
        )}
      </div>
      {editable && (
        <div style={sx("display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;margin-top:10px")}>
          {free
            ? <button type="button" onClick={locate} disabled={!!busy || !way.start.trim()} style={btnL}>{t("Tìm vị trí nơi xuất phát")}</button>
            : <button type="button" onClick={suggest} disabled={!!busy || !hasGpx} style={btnL}>{t("Gợi ý tên đường từ GPX")}</button>}
          <span role="status" style={small}>{busy || (free && spot ? spot.label : t("Tên đường và địa điểm theo © OpenStreetMap contributors."))}</span>
        </div>
      )}
      {free && <p style={{ ...small, marginTop: 8 }}>{t("Hệ thống bấm giờ bằng chip ở thảm Start và Finish, không tự đo quãng đường VĐV đã chạy. Ban tổ chức tự kiểm tra số km.")}</p>}
      {err && <p role="alert" style={sx("margin:8px 0 0;color:#A8340A;font-weight:600")}>{err}</p>}
    </fieldset>
  );
}

/* ---------- 4. Lịch xuất phát (API-30..32) ---------- */

const WAVE_LOOK: Record<string, [string, string, string]> = {
  WAITING: ["CHỜ", "#EEF2F7", "#3A4663"], SCHEDULED: ["CHỜ", "#EEF2F7", "#3A4663"], READY: ["SẴN SÀNG", "#D6F5F0", "#00695E"], RUNNING: ["ĐANG CHẠY", "#FF5A1F", "#0F1A36"],
  STARTED: ["ĐANG CHẠY", "#FF5A1F", "#0F1A36"], CLOSED: ["ĐÃ XONG", "#0F1A36", "#fff"], COMPLETED: ["ĐÃ XONG", "#0F1A36", "#fff"], CANCELED: ["ĐÃ HỦY", "#FFE9E1", "#A8340A"],
};

export function WaveSection({ race }: { race: OrgRaceDetail }) {
  const { t } = useT();
  const list = sortDistances(activeDistances(race.cuLy));
  if (!list.length) return <p style={small}>{t("Thêm cự ly trước, rồi đặt giờ xuất phát cho từng đợt (wave).")}</p>;
  return <div>{list.map((d) => <WaveCard key={d.maCuLy} race={race} d={d} />)}</div>;
}

function WaveCard({ race, d }: { race: OrgRaceDetail; d: Distance }) {
  const { t } = useT();
  const waves = [...d.wave].sort((a, b) => (a.scheduledStartTime ?? "").localeCompare(b.scheduledStartTime ?? ""));
  const runDay = isoToDay(race.thoiGianToChuc);
  const [name, setName] = useState(`Wave ${String.fromCharCode(65 + waves.length)}`);
  const [day, setDay] = useState(runDay);
  const [clock, setClock] = useState(isoToClock(race.thoiGianToChuc) || "05:00");
  const b = useBusy();
  const refresh = useRefreshRace();
  const open = !["FINISHED", "CANCELLED"].includes(race.status);

  async function add() {
    if (!name.trim() || !day || !clock) return b.setErr("Đặt tên, ngày và giờ xuất phát.");
    const ok = await b.run(() => addWave(d.maCuLy, name.trim(), vnToIso(day, clock)), t("Đã thêm wave."));
    if (ok) {
      setName(`Wave ${String.fromCharCode(66 + waves.length)}`);
      refresh(race.maGiai);
    }
  }

  return (
    <section aria-label={t("Lịch xuất phát {ten}", { ten: d.tenCuLy })} style={card}>
      <h3 style={sx("margin:0 0 8px;font-size:19px;font-weight:800")}>{d.tenCuLy}</h3>
      {waves.length === 0 && <p style={{ ...small, margin: "0 0 8px" }}>{t("Chưa có wave. Cần ít nhất một wave đang chờ để nộp hồ sơ.")}</p>}
      {waves.map((w) => <WaveRow key={w.id} race={race} w={w} />)}
      {open && (
        <div style={sx("display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;margin-top:12px;padding-top:12px;border-top:1px dashed #CBD5E1")}>
          <div style={sx("flex:1 1 140px")}><label data-req htmlFor={`wn-${d.maCuLy}`} style={lbl}>{t("Tên wave mới")}</label><input id={`wn-${d.maCuLy}`} value={name} onChange={(e) => setName(e.target.value)} style={inp()} /></div>
          <div style={sx("flex:2 1 240px")}><label data-req htmlFor={`wt-${d.maCuLy}`} style={lbl}>{t("Giờ xuất phát dự kiến")}</label><DateTime id={`wt-${d.maCuLy}`} day={day} clock={clock} onDay={setDay} onClock={setClock} /></div>
          <button type="button" onClick={add} disabled={b.busy} style={btnN}>{b.busy ? t("Đang thêm…") : `+ ${t("Thêm wave")}`}</button>
        </div>
      )}
      <Feedback err={b.err} ok={b.ok} />
    </section>
  );
}

function WaveRow({ race, w }: { race: OrgRaceDetail; w: Distance["wave"][number] }) {
  const { t } = useT();
  const [name, setName] = useState(w.name);
  const [day, setDay] = useState(isoToDay(w.scheduledStartTime));
  const [clock, setClock] = useState(isoToClock(w.scheduledStartTime));
  const [reason, setReason] = useState("");
  const b = useBusy();
  const refresh = useRefreshRace();
  const look = WAVE_LOOK[w.status] ?? [w.status, "#EEF2F7", "#3A4663"];
  const editable = ["SCHEDULED", "WAITING", "READY"].includes(w.status) && !["FINISHED", "CANCELLED"].includes(race.status);
  const running = race.status === "RUNNING";
  const changed = name !== w.name || vnToIso(day, clock) !== (w.scheduledStartTime ? new Date(w.scheduledStartTime).toISOString() : "");

  async function save() {
    if (running && !reason.trim()) return b.setErr("Giải đang chạy: ghi lý do dời giờ để lưu vào nhật ký.");
    const ok = await b.run(() => moveWave(w.id, { gioDuKien: vnToIso(day, clock), tenWave: name.trim(), ...(reason.trim() ? { lyDo: reason.trim() } : {}) }), t("Đã lưu wave."));
    if (ok) refresh(race.maGiai);
  }
  async function remove() {
    const ok = await b.run(() => deleteWave(w.id), t("Đã xóa wave."));
    if (ok) refresh(race.maGiai);
  }

  return (
    <div style={sx("padding:8px 0;border-top:1px solid #EEF2F7")}>
      <div style={sx("display:flex;flex-wrap:wrap;gap:8px;align-items:center")}>
        <input aria-label={t("Tên wave")} value={name} disabled={!editable} onChange={(e) => setName(e.target.value)} style={{ ...inp(), flex: "1 1 140px", width: "auto" }} />
        <div style={sx("flex:2 1 240px")}><DateTime id={`w-${w.id}`} day={day} clock={clock} disabled={!editable} onDay={setDay} onClock={setClock} /></div>
        <span style={tag(look[1], look[2])}>{t(look[0])}</span>
        {editable && changed && <button type="button" onClick={save} disabled={b.busy} style={btnN}>{t("Lưu")}</button>}
        {editable && !running && <button type="button" onClick={remove} disabled={b.busy} aria-label={t("Xóa {ten}", { ten: w.name })} style={sx("min-width:44px;min-height:44px;background:none;border:none;color:#A8340A;font-size:20px;cursor:pointer")}>×</button>}
      </div>
      {editable && changed && running && (
        <input aria-label={t("Lý do dời giờ")} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("Lý do dời giờ (bắt buộc khi giải đang chạy)")} style={{ ...inp(), marginTop: 8 }} />
      )}
      <Feedback err={b.err} ok={b.ok} />
    </div>
  );
}

/* ---------- 5. Hồ sơ xin phép (API-20, API-21) ---------- */

export function DossierSection({ race }: { race: OrgRaceDetail }) {
  const { t } = useT();
  const [file, setFile] = useState<File | null>(null);
  const [agree, setAgree] = useState(false);
  const word = useBusy();
  const send = useBusy();
  const refresh = useRefreshRace();
  const approved = race.hoSo?.status === "APPROVED" || !["DRAFT", "PENDING"].includes(race.status);
  const warn = race.canhBaoCauHinh;

  async function download() {
    await word.run(async () => saveBlob(await apiBlob(`/organizer/races/${race.maGiai}/dossier/pending-word`, "POST"), "ho-so-giai.docx"), t("Đã tải hồ sơ Word."));
  }
  async function submit() {
    if (!file) return send.setErr("Chọn bản hồ sơ đã đóng dấu (PDF, PNG hoặc JPG).");
    if (!agree) return send.setErr("Đánh dấu ô cam kết trước khi nộp.");
    const ok = await send.run(() => submitProof(race.maGiai, file), t("Đã nộp hồ sơ. Giải đã được duyệt và hiện trên trang công khai."));
    if (ok) refresh(race.maGiai);
  }

  if (approved && race.status !== "CANCELLED")
    return (
      <div style={card}>
        <span style={tag("#D6F5F0", "#00695E")}>{t("HỒ SƠ ĐÃ DUYỆT")}</span>
        <p style={sx("margin:10px 0 0")}>{race.hoSo?.confirmedAt ? t("Hồ sơ đã được duyệt ngày {ngay}.", { ngay: fmtDate(race.hoSo.confirmedAt) }) : t("Hồ sơ đã được duyệt.")} {t("Giải hiện trên trang công khai và nhận đăng ký theo lịch đã đặt.")}</p>
      </div>
    );

  return (
    <div>
      {warn.length > 0 && (
        <div style={sx("margin-bottom:16px")}>
          <Notice tone="warn">
            <strong>{t("Cần sửa trước khi nộp:")}</strong>
            <ul style={sx("margin:6px 0 0;padding-left:18px")}>{warn.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
          </Notice>
        </div>
      )}
      <ol style={sx("list-style:none;margin:0;padding:0;display:grid;gap:16px")}>
        <li style={card}>
          <h3 style={sx("margin:0;font-size:19px;font-weight:800")}>1. {t("Tải hồ sơ Word")}</h3>
          <p style={{ ...small, margin: "4px 0 12px" }}>{t("Hệ thống điền sẵn thông tin giải, cự ly, tuyến đường và lịch xuất phát. In ra, ký và đóng dấu đơn vị tổ chức.")}</p>
          <button type="button" onClick={download} disabled={word.busy} style={btnN}>{t(word.busy ? "Đang tạo…" : "Tải hồ sơ Word")}</button>
          <Feedback err={word.err} ok={word.ok} />
        </li>
        <li style={card}>
          <h3 style={sx("margin:0;font-size:19px;font-weight:800")}>2. {t("Nộp bản có dấu mộc")}</h3>
          <p style={{ ...small, margin: "4px 0 12px" }}>{t("Chụp hoặc quét bản đã đóng dấu. Nhận PDF, PNG hoặc JPG, tối đa 15 MB.")}</p>
          <label style={{ ...btnL, position: "relative" }}>
            {file ? file.name : t("Chọn tệp hồ sơ")}
            <input type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} style={sx("position:absolute;inset:0;opacity:0;cursor:pointer")} />
          </label>
          <label style={sx("display:flex;gap:10px;align-items:flex-start;margin-top:14px;cursor:pointer")}>
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} style={sx("width:20px;height:20px;margin-top:2px;accent-color:#0F1A36")} />
            <span>{t("Tôi cam kết bản có dấu mộc là văn bản thật do cơ quan có thẩm quyền xác nhận, đúng 100% với thực tế tổ chức. Ban tổ chức tự chịu trách nhiệm pháp lý về hồ sơ này; SprintHub không chịu trách nhiệm theo Điều khoản dành cho Ban tổ chức.")}</span>
          </label>
          <button type="button" onClick={submit} disabled={send.busy} style={{ ...btnO, marginTop: 14 }}>{t(send.busy ? "Đang nộp…" : "Nộp hồ sơ")}</button>
          <Feedback err={send.err} ok={send.ok} />
        </li>
      </ol>
    </div>
  );
}

/* ---------- 6. Sao chép và hủy giải (API-17, API-19) ---------- */

export function CloneForm({ race, onClose }: { race: OrgRaceDetail; onClose: () => void }) {
  const { t } = useT();
  const router = useRouter();
  const next = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 365 * 864e5).toISOString() : "");
  const [agree, setAgree] = useState(false);
  const [showTermsError, setShowTermsError] = useState(false);
  const [name, setName] = useState(`${race.tenGiai} (${t("bản sao")})`);
  const [dt, setDt] = useState(() => ({
    runD: isoToDay(next(race.thoiGianToChuc)), runT: isoToClock(race.thoiGianToChuc) || "05:00",
    openD: isoToDay(next(race.hanMoDangKy)), openT: isoToClock(race.hanMoDangKy) || "08:00",
    closeD: isoToDay(next(race.hanDongDangKy)), closeT: isoToClock(race.hanDongDangKy) || "23:59",
  }));
  const b = useBusy();
  const refresh = useRefreshRace();
  async function go() {
    if (!agree) {
      setShowTermsError(true);
      return;
    }
    if (!name.trim() || !dt.runD || !dt.openD || !dt.closeD) return b.setErr("Điền tên và đủ ba mốc ngày.");
    let id = "";
    const ok = await b.run(async () => {
      id = (await cloneRace(race.maGiai, { dongYDieuKhoan: agree, tenGiaiMoi: name.trim(), thoiGianToChucMoi: vnToIso(dt.runD, dt.runT), hanMoDangKyMoi: vnToIso(dt.openD, dt.openT), hanDongDangKyMoi: vnToIso(dt.closeD, dt.closeT) })).maGiai;
    }, t("Đã tạo bản sao nháp."));
    if (ok && id) {
      refresh();
      router.push(`/quan-ly/giai/${id}/thong-tin`);
    }
  }
  return (
    <div style={{ ...card, borderColor: "#0F1A36", borderWidth: 1.5 }}>
      <h3 style={sx("margin:0;font-size:19px;font-weight:800")}>{t("Sao chép giải thành bản nháp mới")}</h3>
      <p style={{ ...small, margin: "4px 0 12px" }}>{t("Giữ cự ly, nhóm tuổi và tuyến đường. Hãy tạo lại wave và cấu hình tài khoản nhận tiền. Bản sao không có VĐV, kết quả hoặc hồ sơ.")}</p>
      <div style={grid}>
        <Field id="cl-ten" label="Tên giải mới" full><input id="cl-ten" value={name} onChange={(e) => setName(e.target.value)} style={inp()} /></Field>
        <Field id="cl-run" label="Ngày chạy"><DateTime id="cl-run" day={dt.runD} clock={dt.runT} onDay={(v) => setDt({ ...dt, runD: v })} onClock={(v) => setDt({ ...dt, runT: v })} /></Field>
        <Field id="cl-open" label="Mở đăng ký"><DateTime id="cl-open" day={dt.openD} clock={dt.openT} onDay={(v) => setDt({ ...dt, openD: v })} onClock={(v) => setDt({ ...dt, openT: v })} /></Field>
        <Field id="cl-close" label="Đóng đăng ký"><DateTime id="cl-close" day={dt.closeD} clock={dt.closeT} onDay={(v) => setDt({ ...dt, closeD: v })} onClock={(v) => setDt({ ...dt, closeT: v })} /></Field>
      </div>
      <OrganizerTerms agree={agree} onAgree={setAgree} error={showTermsError && !agree} />
      <div style={sx("display:flex;flex-wrap:wrap;gap:8px;margin-top:16px")}>
        <button type="button" onClick={go} disabled={b.busy} style={btnO}>{t(b.busy ? "Đang sao chép…" : "Tạo bản sao")}</button>
        <button type="button" onClick={onClose} style={btnL}>{t("Đóng")}</button>
      </div>
      <Feedback err={b.err} ok={b.ok} />
    </div>
  );
}

export function DangerSection({ race }: { race: OrgRaceDetail }) {
  const { t } = useT();
  const [ask, setAsk] = useState(false);
  const [reason, setReason] = useState("");
  const b = useBusy();
  const refresh = useRefreshRace();
  const done = ["FINISHED", "CANCELLED"].includes(race.status);
  async function go() {
    let n = 0;
    const ok = await b.run(async () => { n = (await cancelRace(race.maGiai, reason.trim())).soNguoiNhan; }, "");
    if (ok) {
      b.setOk(t("Đã hủy giải. {n} người nhận được thông báo kèm lý do.", { n }));
      setAsk(false);
      refresh(race.maGiai);
    }
  }
  return (
    <div style={{ ...card, borderColor: "#A8340A" }}>
      <h3 style={sx("margin:0;font-size:19px;font-weight:800;color:#A8340A")}>{t("Hủy giải chạy")}</h3>
      <p style={sx("margin:6px 0 14px")}>{t("Giải chuyển sang ĐÃ HỦY và ngừng nhận đăng ký. Toàn bộ VĐV đã đăng ký nhận được thông báo. Thao tác này không thể hoàn tác.")}</p>
      {done ? (
        <p style={small}>{t(race.status === "CANCELLED" ? "Giải này đã hủy." : "Giải đã kết thúc, không hủy được nữa.")}</p>
      ) : !ask ? (
        <button type="button" onClick={() => setAsk(true)} style={btnD}>{t("Hủy giải này")}</button>
      ) : (
        <div>
          <label data-req htmlFor="ly-do-huy" style={lbl}>{t("Lý do hủy (gửi kèm thông báo cho VĐV)")}</label>
          <textarea id="ly-do-huy" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} style={area()} />
          <div style={sx("display:flex;flex-wrap:wrap;gap:8px;margin-top:12px")}>
            <button type="button" onClick={go} disabled={!reason.trim() || b.busy} style={{ ...btnD, background: "#A8340A", color: "#fff", opacity: reason.trim() ? 1 : 0.45 }}>{t(b.busy ? "Đang hủy…" : "Xác nhận hủy giải")}</button>
            <button type="button" onClick={() => { setAsk(false); setReason(""); }} style={btnL}>{t("Không hủy nữa")}</button>
          </div>
        </div>
      )}
      <Feedback err={b.err} ok={b.ok} />
    </div>
  );
}

/* ---------- Tóm tắt nhanh cấu hình (cột phải của trình tạo giải) ---------- */

export function useReadiness(race?: OrgRaceDetail) {
  return useMemo(() => {
    const list = race ? activeDistances(race.cuLy) : [];
    return [
      { label: "Thông tin chung", ok: !!race },
      { label: "Cự ly", ok: list.length > 0 },
      { label: "Nhóm tuổi", ok: list.length > 0 && list.every((d) => d.nhomTuoi.length > 0) },
      { label: "Tuyến đường và trạm", ok: list.length > 0 && list.every((d) => d.tram.some((t) => t.checkpointType === "START") && d.tram.some((t) => t.checkpointType === "FINISH")) },
      { label: "Lịch xuất phát", ok: list.length > 0 && list.every((d) => d.wave.length > 0) },
      { label: "Hồ sơ xin phép", ok: !!race && (race.hoSo?.status === "APPROVED" || !["DRAFT", "PENDING"].includes(race.status)) },
    ];
  }, [race]);
}

export const SectionTitle = ({ children, sub }: { children: React.ReactNode; sub?: string }) => (
  <div style={sx("margin-bottom:12px")}>
    <h2 style={H2}>{children}</h2>
    {sub && <p style={{ ...small, margin: 0 }}>{sub}</p>}
  </div>
);
