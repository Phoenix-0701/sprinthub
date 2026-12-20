"use client";

import { cloneElement, isValidElement } from "react";

import Link from "next/link";
import Image from "next/image";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ErrorState, Notice, Shell, fieldErr, inputStyle, labelStyle } from "@/components/ui";
import { ApiError, errorText } from "@/lib/api";
import { fmtDate, fmtMoney, fmtTime, transferCode } from "@/lib/format";
import { activeDistances, regPhase, sortDistances, usePublicRace, type Distance, type RaceDetail } from "@/lib/races";
import {
  SHIRT_SIZES, ageOn, canPay, createRegistration, groupFor, newKey, orderState, payManual,
  updateProfile, useProfile, useRegistration, type Registration, type RegistrationDetail,
} from "@/lib/registrations";
import { useSession, type Profile } from "@/lib/session";
import { sx } from "@/lib/sx";
import { matchesRegistration, receiptError, resumeLink } from "@/lib/registration-rules";
import { tr, useT } from "@/lib/i18n";

const TITLES = { 1: "Chọn cự ly", 2: "Thông tin của bạn", 3: "Đọc điều lệ", 4: "Thanh toán", 5: "Đã nhận đơn của bạn" } as const;
type Step = 1 | 2 | 3 | 4 | 5;

const btnNext = sx("min-height:48px;padding:0 32px;background:#FF5A1F;color:#0F1A36;border:none;border-radius:6px;font:inherit;font-weight:800;font-size:15px;cursor:pointer");
const btnBack = sx("min-height:44px;padding:0 24px;background:transparent;color:#0F1A36;border:1.5px solid #0F1A36;border-radius:6px;font:inherit;font-weight:700;cursor:pointer");
const linkOrange = sx("display:inline-flex;align-items:center;min-height:44px;padding:0 24px;background:#FF5A1F;color:#0F1A36;font-weight:800;text-decoration:none;border-radius:6px");
const linkOutline = sx("display:inline-flex;align-items:center;min-height:44px;padding:0 24px;border:1.5px solid #0F1A36;font-weight:700;text-decoration:none;border-radius:6px");

export default function Page() {
  return (
    <Suspense>
      <RegisterRace />
    </Suspense>
  );
}

function RegisterRace() {
  const { maGiai } = useParams<{ maGiai: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const s = useSession();
  const { t } = useT();
  const race = usePublicRace(maGiai, true);
  const link = resumeLink(params);
  const resumeId = link.kind === "resume" ? link.id : null;

  useEffect(() => {
    if (s === null) router.replace(`/dang-nhap?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  }, [s, router]);

  const profile = useProfile(!!s);
  const resume = useRegistration(s ? resumeId : null);

  let body: React.ReactNode;
  if (race.isError) body = <ErrorState error={race.error} onRetry={() => race.refetch()} />;
  else if (!race.data || !s || profile.isPending || (resumeId && (resume.isPending || !resume.isFetchedAfterMount && resume.isFetching)) || (!race.isFetchedAfterMount && race.isFetching)) body = <p style={sx("color:#3A4663")}>{t("Đang tải...")}</p>;
  else if (profile.isError) body = <ErrorState error={profile.error} onRetry={() => profile.refetch()} />;
  else if (race.data.maGiai !== maGiai || link.kind === "invalid" ||
      (link.kind === "resume" && (resume.isError || !matchesRegistration(link, race.data, resume.data))))
    body = <OrderLinkError />;
  else if (!s.user.roles.includes("RUNNER"))
    body = <Notice tone="warn">{t("Tài khoản này không có vai trò vận động viên nên không đăng ký giải được. Hãy đăng nhập bằng tài khoản VĐV.")}</Notice>;
  else
    body = (
      <Wizard
        key={JSON.stringify([s.user.email, maGiai, resumeId, params.get("culy"), resume.data?.maCuLy])}
        race={race.data}
        profile={profile.data}
        initialDist={resume.data?.maCuLy ?? params.get("culy")}
        resumed={resume.data ?? null}
      />
    );

  return (
    <Shell active="races">
      <main style={sx("max-width:1200px;margin:0 auto;padding:20px clamp(16px,3vw,48px) 56px")}>{body}</main>
    </Shell>
  );
}

function OrderLinkError() {
  const { t } = useT();
  return (
    <Notice tone="warn">
      {t("Không thể xác nhận đơn cho giải và cự ly này. Hãy mở lại đơn từ Trang của tôi trước khi chuyển khoản.")}{" "}
      <Link href="/cua-toi" style={sx("font-weight:700")}>{t("Đến trang của tôi")}</Link>
    </Notice>
  );
}

function Wizard({ race, profile, initialDist, resumed }: { race: RaceDetail; profile: Profile; initialDist: string | null; resumed: RegistrationDetail | null }) {
  const qc = useQueryClient();
  const router = useRouter();
  const { t } = useT();
  const dists = useMemo(() => sortDistances(activeDistances(race.cuLy)), [race.cuLy]);
  const phase = regPhase(race);
  const [step, setStep] = useState<Step>(() => (resumed ? (canPay(resumed) ? 4 : 5) : 1));
  const [dist, setDist] = useState<string>(() => (initialDist && dists.some((d) => d.maCuLy === initialDist) ? initialDist : dists[0]?.maCuLy ?? ""));
  const picked = dists.find((d) => d.maCuLy === dist);

  // Bước 2: thông tin. Ngày sinh và giới tính bắt buộc để xếp nhóm tuổi.
  const [f, setF] = useState({
    hoTen: profile.hoTen ?? "",
    ngaySinh: profile.ngaySinh ?? "",
    gioiTinh: (profile.gioiTinh ?? "") as string,
    sdt: profile.sdt ?? "",
    tenLHKC: profile.tenLHKC ?? "",
    sdtLHKC: profile.sdtLHKC ?? "",
    quanHeLHKC: profile.quanHeLHKC ?? "",
    coAo: resumed?.coAo ?? "",
    nhomThiDau: "",
    tenGiamHo: "",
    sdtGiamHo: "",
    quanHeGiamHo: "",
  });
  const set = (k: keyof typeof f) => (v: string) => {
    setF((x) => ({ ...x, [k]: v }));
    setErrs((e) => ({ ...e, [k]: "" }));
  };
  const [errs, setErrs] = useState<Record<string, string>>({});
  const age = ageOn(f.ngaySinh || null, race.thoiGianToChuc);
  const gender = f.gioiTinh === "OTHER" ? f.nhomThiDau : f.gioiTinh;
  const group = picked ? groupFor(picked.nhomTuoi, gender, age) : null;
  const minor = age !== null && age < 18;

  const [agree, setAgree] = useState(false);
  const [agreeErr, setAgreeErr] = useState(false);
  const [order, setOrder] = useState<Registration | null>(resumed);
  const [brokenQr, setBrokenQr] = useState<string | null>(null);
  // Sau khi giữ chỗ, cả đơn mới và đơn mở lại đều đọc người nhận từ API-41.
  const transfer = resumed?.chuyenKhoan;
  const needsBank = step === 4 ? !transfer : step < 4 && Number(picked?.lePhi) > 0 && !race.coTaiKhoanNhanTien;
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<React.ReactNode>("");
  // Một khóa cho mỗi lần thao tác; giữ nguyên khi người dùng bấm thử lại cùng nội dung.
  const keys = useRef<Record<string, { key: string; sig: string }>>({});
  const keyFor = (name: string, sig: string) => {
    const k = keys.current[name];
    if (k && k.sig === sig) return k.key;
    const key = newKey();
    keys.current[name] = { key, sig };
    return key;
  };

  const validateInfo = () => {
    const e: Record<string, string> = {};
    if (!f.hoTen.trim()) e.hoTen = t("Hãy nhập họ tên.");
    if (!f.ngaySinh) e.ngaySinh = t("Cần ngày sinh để xếp nhóm tuổi.");
    if (!f.gioiTinh) e.gioiTinh = t("Cần giới tính để xếp hạng.");
    if (f.gioiTinh === "OTHER" && !f.nhomThiDau) e.nhomThiDau = t("Chọn nhóm thi đấu Nam hoặc Nữ.");
    if (f.sdt && !/^\+?[0-9]{9,15}$/.test(f.sdt.replace(/\s/g, ""))) e.sdt = t("Số điện thoại gồm 9 đến 15 chữ số.");
    if (f.sdtLHKC && !/^\+?[0-9]{9,15}$/.test(f.sdtLHKC.replace(/\s/g, ""))) e.sdtLHKC = t("Số điện thoại gồm 9 đến 15 chữ số.");
    if (!f.coAo) e.coAo = t("Chọn cỡ áo.");
    if (picked?.tuoiToiThieu && age !== null && age < picked.tuoiToiThieu) e.ngaySinh = t("Cự ly {d} yêu cầu từ {n} tuổi vào ngày chạy.", { d: picked.tenCuLy, n: picked.tuoiToiThieu });
    if (minor) {
      if (!f.tenGiamHo.trim()) e.tenGiamHo = t("Bắt buộc với VĐV dưới 18 tuổi.");
      if (!/^\+?[0-9 ()-]{7,22}$/.test(f.sdtGiamHo)) e.sdtGiamHo = t("Nhập số điện thoại người giám hộ.");
      if (!f.quanHeGiamHo.trim()) e.quanHeGiamHo = t("Bắt buộc với VĐV dưới 18 tuổi.");
    }
    if (!e.ngaySinh && !e.gioiTinh && !e.nhomThiDau && picked && age !== null && !group) e.ngaySinh = t("Cự ly này không có nhóm tuổi phù hợp với bạn.");
    setErrs(e);
    return Object.keys(e).length === 0;
  };

  const submitOrder = async () => {
    if (!picked || !race.phienBanDieuLe) return;
    // Lưu phần hồ sơ đã sửa (API-10) trước khi tạo đơn, vì back-end lấy ngày sinh và giới tính từ hồ sơ.
    const patch: Record<string, string | null> = {};
    const norm = (v: string) => (v.trim() ? v.trim() : null);
    const pairs: [keyof Profile, string][] = [
      ["hoTen", f.hoTen], ["ngaySinh", f.ngaySinh], ["gioiTinh", f.gioiTinh], ["sdt", f.sdt.replace(/\s/g, "")],
      ["tenLHKC", f.tenLHKC], ["sdtLHKC", f.sdtLHKC.replace(/\s/g, "")], ["quanHeLHKC", f.quanHeLHKC],
    ];
    for (const [k, v] of pairs) if ((profile[k] ?? null) !== norm(v)) patch[k] = norm(v);
    if (Object.keys(patch).length) await updateProfile(patch);
    const body = {
      maCuLy: picked.maCuLy,
      dongYDieuLe: true as const,
      phienBanDieuLe: race.phienBanDieuLe,
      coAo: f.coAo,
      ...(f.gioiTinh === "OTHER" ? { nhomThiDau: f.nhomThiDau as "MALE" | "FEMALE" } : {}),
      ...(minor ? { tenGiamHo: f.tenGiamHo.trim(), sdtGiamHo: f.sdtGiamHo.trim(), quanHeGiamHo: f.quanHeGiamHo.trim() } : {}),
    };
    const o = await createRegistration(body, keyFor("register", JSON.stringify(body)));
    qc.invalidateQueries({ queryKey: ["my-registrations"] });
    if (o.maGiai !== race.maGiai) throw new Error(t("Không thể xác nhận giải của đơn."));
    if (o.ttThanhToan !== "PAID") {
      const query = new URLSearchParams({ don: o.maDangKy, culy: picked.maCuLy });
      router.replace(`/giai/${race.maGiai}/dang-ky?${query}`);
      return;
    }
    setOrder(o);
    setStep(5);
  };

  const submitPayment = async () => {
    if (!order || order.maGiai !== race.maGiai || !picked || !canPay(order) || regPhase(race) !== "open") {
      setErr(t("Đơn này không còn thanh toán được."));
      return;
    }
    if (!file) {
      setErr(t("Hãy chọn ảnh biên lai chuyển khoản."));
      return;
    }
    await payManual(order.maDangKy, file, note, keyFor("manual", `${order.maDangKy}|${file.name}|${file.size}|${note}`));
    qc.invalidateQueries({ queryKey: ["my-registrations"] });
    qc.invalidateQueries({ queryKey: ["registration", order.maDangKy] });
    setOrder({ ...order, ttThanhToan: "PAYMENT_PENDING", giuCho: "CONFIRMED", paymentExpiresAt: null });
    setStep(5);
  };

  const next = async () => {
    if (needsBank) return;
    setErr("");
    if (step === 1) {
      if (!picked) return;
      setStep(2);
      return;
    }
    if (step === 2) {
      if (validateInfo()) setStep(3);
      return;
    }
    setBusy(true);
    try {
      if (step === 3) {
        if (!agree) {
          setAgreeErr(true);
          return;
        }
        await submitOrder();
      } else if (step === 4) await submitPayment();
    } catch (e) {
      setErr(explain(e, race.maGiai));
    } finally {
      setBusy(false);
    }
  };

  if (order && (order.maGiai !== race.maGiai || !picked)) return <OrderLinkError />;
  if (step === 4 && (phase !== "open" || !order || !canPay(order))) return <OrderLinkError />;
  if (!resumed && phase !== "open")
    return (
      <>
        <Back race={race} />
        <h1 style={sx("margin:0;font-size:22px;font-weight:800")}>{t("Đăng ký giải chạy")}</h1>
        <div style={sx("margin-top:16px;max-width:640px")}>
          <Notice tone="info">
            {phase === "before"
              ? t("Giải chưa mở đăng ký. Cổng mở ngày {date}.", { date: fmtDate(race.hanMoDangKy) })
              : t("Giải đã đóng đăng ký hoặc không còn nhận đơn.")}
          </Notice>
        </div>
      </>
    );
  if (!race.phienBanDieuLe || !dists.length)
    return (
      <>
        <Back race={race} />
        <Notice tone="info">{t("Ban tổ chức chưa công bố đủ cự ly và điều lệ, nên chưa nhận đơn.")}</Notice>
      </>
    );

  const fill = ((Math.min(Math.max(step - 1, 0), 3) / 3) * 75).toFixed(2) + "%";
  const nextLabel = step === 3 ? t("Đồng ý và giữ chỗ") : step === 4 ? t("Gửi đơn và biên lai") : t("Tiếp tục");
  const expiresAt = order?.paymentExpiresAt ?? null;

  return (
    <>
      <Back race={race} />
      <h1 style={sx("margin:0;text-wrap:balance;font-size:22px;font-weight:800;line-height:1.3")}>{t(TITLES[step])}</h1>

      <ol aria-label={t("Các bước đăng ký")} style={sx("list-style:none;margin:28px 0 36px;padding:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));position:relative")}>
        <span aria-hidden="true" style={sx("position:absolute;left:12.5%;right:12.5%;top:38px;height:4px;background:#E2E8F0;border-radius:2px")} />
        <span aria-hidden="true" style={sx(`position:absolute;left:12.5%;width:${fill};top:38px;height:4px;background:#0F1A36;border-radius:2px;transition:width .4s ease`)} />
        {["Cự ly", "Thông tin", "Điều lệ", "Thanh toán"].map((l, i) => {
          const n = i + 1;
          return (
            <li key={l} aria-current={step === n ? "step" : undefined} style={sx("position:relative;text-align:center")}>
              <span aria-hidden="true" style={sx(`display:inline-block;min-width:40px;background:#fff;border-radius:5px 5px 2px 2px;box-shadow:${step >= n ? "inset 0 0 0 1.5px #0F1A36" : "inset 0 0 0 1.5px #8391A8"};overflow:hidden`)}>
                <span style={sx(`display:block;height:8px;background:${step > n ? "#0F1A36" : step === n ? "#FF5A1F" : "#CBD5E1"};transition:background .3s`)} />
                <span style={sx(`display:block;padding:0 10px 2px;font-weight:900;font-size:16px;line-height:1.4;color:${step < n ? "#3A4663" : "#0F1A36"}`)}>{n}</span>
              </span>
              <span aria-hidden="true" style={sx(`display:block;width:3px;height:8px;margin:0 auto;background:${step >= n ? "#0F1A36" : "#CBD5E1"}`)} />
              <span style={sx(`display:block;margin-top:14px;font-size:14px;font-weight:${step === n ? 800 : 500};color:${step < n ? "#3A4663" : "#0F1A36"}`)}>{t(l)}</span>
            </li>
          );
        })}
      </ol>

      <div style={sx("display:flex;flex-wrap:wrap;gap:40px 48px;align-items:flex-start")}>
        <div className="fade-up" key={step} style={sx("flex:999 1 560px;min-width:0")}>
          {step === 1 && (
            <fieldset style={sx("border:none;margin:0;padding:0")}>
              <legend style={sx("font-weight:700;font-size:20px;padding:0;margin-bottom:8px")}>{t("Bạn muốn chạy bao xa?")}</legend>
              <div style={sx("border-top:1px solid #E2E8F0")}>
                {dists.map((d) => {
                  const on = d.maCuLy === dist;
                  return (
                    <label key={d.maCuLy} style={sx(`display:grid;grid-template-columns:24px 72px minmax(0,1fr) auto;align-items:center;gap:16px;min-height:72px;padding:12px 4px;border-bottom:1px solid #E2E8F0;background:${on ? "#fff" : "transparent"};cursor:pointer;transition:background .2s`)}>
                      <input type="radio" name="culy" checked={on} onChange={() => setDist(d.maCuLy)} style={sx("width:20px;height:20px;margin:0;accent-color:#0F1A36")} />
                      <span style={sx("font-weight:900;font-size:26px;line-height:1")}>{d.tenCuLy}</span>
                      <span style={sx("font-size:14px;color:#3A4663")}>{distNote(d)}</span>
                      <span style={sx("font-weight:800")}>{fmtMoney(d.lePhi)}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}

          {step === 2 && (
            <>
              <p style={sx("margin:0 0 16px;padding:12px 16px;background:#E2EAFB;color:#123F8C;border-radius:6px;font-weight:500")}>
                {t("Thông tin lấy từ hồ sơ của bạn. Sửa ở đây sẽ cập nhật luôn hồ sơ khi bạn giữ chỗ.")}
              </p>
              <div style={sx("display:grid;grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr));gap:16px")}>
                <Field req id="ht" label="Họ tên" err={errs.hoTen}><input id="ht" autoComplete="name" value={f.hoTen} onChange={(e) => set("hoTen")(e.target.value)} style={inputStyle(!!errs.hoTen)} /></Field>
                <Field req id="ns" label="Ngày sinh" err={errs.ngaySinh}><input id="ns" type="date" value={f.ngaySinh} max={new Date().toISOString().slice(0, 10)} onChange={(e) => set("ngaySinh")(e.target.value)} style={inputStyle(!!errs.ngaySinh)} /></Field>
                <Field req id="gt" label="Giới tính" err={errs.gioiTinh}>
                  <select id="gt" value={f.gioiTinh} onChange={(e) => set("gioiTinh")(e.target.value)} style={inputStyle(!!errs.gioiTinh)}>
                    <option value="">{t("Chọn giới tính")}</option>
                    <option value="FEMALE">{t("Nữ")}</option>
                    <option value="MALE">{t("Nam")}</option>
                    <option value="OTHER">{t("Khác")}</option>
                  </select>
                </Field>
                {f.gioiTinh === "OTHER" && (
                  <Field req id="ntd" label="Nhóm thi đấu" err={errs.nhomThiDau}>
                    <select id="ntd" value={f.nhomThiDau} onChange={(e) => set("nhomThiDau")(e.target.value)} style={inputStyle(!!errs.nhomThiDau)}>
                      <option value="">{t("Chọn nhóm")}</option>
                      <option value="FEMALE">{t("Nữ")}</option>
                      <option value="MALE">{t("Nam")}</option>
                    </select>
                  </Field>
                )}
                <Field req id="sdt" label="Số điện thoại" err={errs.sdt}><input id="sdt" type="tel" autoComplete="tel" value={f.sdt} onChange={(e) => set("sdt")(e.target.value)} style={inputStyle(!!errs.sdt)} /></Field>
                <Field id="em" label="Email"><input id="em" type="email" value={profile.email} readOnly style={{ ...inputStyle(), background: "#F1F5F9", color: "#3A4663" }} /></Field>
                <Field req id="ao" label="Cỡ áo" err={errs.coAo}>
                  <select id="ao" value={f.coAo} onChange={(e) => set("coAo")(e.target.value)} style={inputStyle(!!errs.coAo)}>
                    <option value="">{t("Chọn cỡ áo")}</option>
                    {SHIRT_SIZES.map((x) => <option key={x}>{x}</option>)}
                  </select>
                </Field>
                <Field id="lh" label="Người liên hệ khẩn cấp"><input id="lh" value={f.tenLHKC} onChange={(e) => set("tenLHKC")(e.target.value)} style={inputStyle()} /></Field>
                <Field id="lhs" label="Số điện thoại khẩn cấp" err={errs.sdtLHKC}><input id="lhs" type="tel" value={f.sdtLHKC} onChange={(e) => set("sdtLHKC")(e.target.value)} style={inputStyle(!!errs.sdtLHKC)} /></Field>
                <Field id="lhq" label="Quan hệ với bạn"><input id="lhq" value={f.quanHeLHKC} onChange={(e) => set("quanHeLHKC")(e.target.value)} placeholder={t("Ví dụ: anh trai")} style={inputStyle()} /></Field>
              </div>
              {minor && (
                <div className="fade-up" style={sx("margin-top:20px;padding:16px;background:#FCEFC9;border-radius:6px")}>
                  <h2 style={sx("margin:0 0 4px;font-size:16px;font-weight:800;color:#7A4E00")}>{t("Người giám hộ")}</h2>
                  <p style={sx("margin:0 0 12px;color:#7A4E00;font-size:14px")}>{t("Bạn sẽ {n} tuổi vào ngày chạy, nên cần thông tin người giám hộ.", { n: age ?? "" })}</p>
                  <div style={sx("display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:12px 16px")}>
                    <Field req id="gh" label="Họ tên" err={errs.tenGiamHo}><input id="gh" value={f.tenGiamHo} onChange={(e) => set("tenGiamHo")(e.target.value)} style={inputStyle(!!errs.tenGiamHo)} /></Field>
                    <Field req id="ghs" label="Số điện thoại" err={errs.sdtGiamHo}><input id="ghs" type="tel" value={f.sdtGiamHo} onChange={(e) => set("sdtGiamHo")(e.target.value)} style={inputStyle(!!errs.sdtGiamHo)} /></Field>
                    <Field req id="ghq" label="Quan hệ" err={errs.quanHeGiamHo}><input id="ghq" value={f.quanHeGiamHo} onChange={(e) => set("quanHeGiamHo")(e.target.value)} placeholder={t("Ví dụ: mẹ")} style={inputStyle(!!errs.quanHeGiamHo)} /></Field>
                  </div>
                </div>
              )}
              <div style={sx("display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:16px;padding:12px 16px;background:#fff;border:1px solid #E2E8F0;border-radius:6px")}>
                <span style={sx("font-weight:600")}>{t("Nhóm thi đấu")}</span>
                <span style={sx("font-variant-numeric:tabular-nums;font-size:14px;font-weight:700")}>
                  {group ? group.label : age === null || !gender ? t("Chưa xác định") : t("Không có nhóm phù hợp")}
                </span>
                <span style={sx("color:#56617A")}>{age !== null ? t("Hệ thống tự xếp theo ngày sinh và giới tính, bạn {n} tuổi vào ngày chạy.", { n: age }) : t("Hệ thống tự xếp theo ngày sinh và giới tính.")}</span>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <div style={sx("padding:20px;background:#fff;border:1px solid #E2E8F0;border-radius:8px;max-height:300px;overflow:auto")}>
                <h2 style={sx("margin:0 0 8px;font-size:17px;font-weight:800;line-height:1.3")}>{t("Điều lệ giải {name}", { name: race.tenGiai })}</h2>
                <ul style={sx("margin:0;padding-left:20px;display:flex;flex-direction:column;gap:8px;text-wrap:pretty")}>
                  <li>{t("Xếp hạng chung cuộc và trao giải top đầu dùng Gun Time; xếp hạng nhóm tuổi dùng Chip Time.")}</li>
                  <li>{t("Bạn phải đến trạm trước giờ COT. Qua COT, kết quả có thể ghi là DNF.")}</li>
                  <li>{t("Không đổi BIB hoặc chip cho người khác. Vi phạm có thể bị DSQ.")}</li>
                  <li>{t("Khiếu nại kết quả được gửi đến hết {h} giờ sau khi công bố.", { h: race.hanKhieuNai })}</li>
                  <li>{t("Suất được giữ 30 phút sau khi bạn đồng ý điều lệ. Quá thời gian chưa thanh toán, suất được trả lại.")}</li>
                </ul>
                {race.dieuLeUrl && (
                  <p style={sx("margin:12px 0 0")}>
                    <a href={race.dieuLeUrl} target="_blank" rel="noreferrer" style={sx("font-weight:700")}>{t("Đọc điều lệ đầy đủ (phiên bản {v})", { v: race.phienBanDieuLe })}</a>
                  </p>
                )}
              </div>
              <label style={sx("display:flex;gap:12px;align-items:flex-start;margin-top:16px;padding:12px 0;font-weight:600;cursor:pointer")}>
                <input type="checkbox" checked={agree} onChange={(e) => { setAgree(e.target.checked); setAgreeErr(false); }} style={sx("flex:none;width:24px;height:24px;accent-color:#0F1A36")} />
                {t("Tôi đã đọc và đồng ý với điều lệ của giải (phiên bản {v}).", { v: race.phienBanDieuLe })}
              </label>
              {agreeErr && <p role="alert" style={sx("margin:0;color:#A8340A;font-weight:600")}>{t("Bạn cần đồng ý với điều lệ để đi tiếp.")}</p>}
            </>
          )}

          {step === 4 && order && transfer && (
            <>
              <fieldset style={sx("display:flex;flex-wrap:wrap;gap:12px 24px;border:0;padding:0;margin:0 0 20px")}>
                <legend style={sx("margin-bottom:8px;font-weight:700")}>{t("Phương thức thanh toán")}</legend>
                <label><input type="radio" name="method" value="manual" checked readOnly /> {t("Chuyển khoản thủ công")}</label>
                <label style={sx("color:#56617A")}><input type="radio" name="method" value="vnpay" disabled /> VNPay · {t("Đang phát triển")}</label>
              </fieldset>
              <h2 style={sx("margin:0;font-weight:700;font-size:20px")}>{t("Chuyển khoản cho ban tổ chức")}</h2>
              <p style={sx("margin:4px 0 0;color:#3A4663;font-size:15px")}>{t("Đơn ở trạng thái chờ đối soát cho đến khi ban tổ chức xác nhận biên lai.")}</p>
                <div className="fade-up" style={sx("margin-top:16px;padding:16px 0 0;border-top:1px solid #E2E8F0")}>
                  {transfer.maQRThanhToan && brokenQr !== transfer.maQRThanhToan && (
                    <figure style={sx("margin:0 0 16px;display:flex;flex-wrap:wrap;gap:12px 16px;align-items:center")}>
                      <Image unoptimized loading="eager" src={transfer.maQRThanhToan} onError={() => setBrokenQr(transfer.maQRThanhToan)} alt={t("Mã QR nhận tiền của ban tổ chức")} width={200} height={200} style={sx("object-fit:contain;background:#fff;border:1px solid #CBD5E1;border-radius:8px")} />
                      <figcaption style={sx("flex:1 1 220px;color:#3A4663;font-size:15px")}>{t("Quét mã bằng app ngân hàng. Nhập đúng số tiền và nội dung bên dưới để ban tổ chức đối soát. Tiền chuyển thẳng cho ban tổ chức, Sprinthub không thu hộ.")}</figcaption>
                    </figure>
                  )}
                  <dl style={sx("margin:0;display:grid;grid-template-columns:auto 1fr;gap:6px 16px")}>
                    <dt style={sx("color:#56617A")}>{t("Tên ngân hàng")}</dt><dd style={sx("margin:0;font-weight:700;overflow-wrap:anywhere")}>{transfer.tenNganHang}</dd>
                    <dt style={sx("color:#56617A")}>{t("Số tài khoản")}</dt><dd style={sx("margin:0;font-weight:700;overflow-wrap:anywhere;user-select:all")}>{transfer.soTaiKhoan}</dd>
                    <dt style={sx("color:#56617A")}>{t("Số tiền")}</dt><dd style={sx("margin:0;font-weight:700")}>{fmtMoney(order.soTienPhaiThu)}</dd>
                    {race.thongTinLienHe && <><dt style={sx("color:#56617A")}>{t("Liên hệ BTC")}</dt><dd style={sx("margin:0;overflow-wrap:anywhere")}>{race.thongTinLienHe}</dd></>}
                    <dt style={sx("color:#56617A")}>{t("Nội dung")}</dt><dd style={sx("margin:0;font-variant-numeric:tabular-nums;font-weight:700")}>{transferNote(order, picked, f.hoTen)}</dd>
                  </dl>
                  <p style={sx("color:#3A4663;font-size:14px")}>{t("Kiểm tra ngân hàng, số tài khoản và người nhận trước khi chuyển. Nếu thông tin không khớp, hãy dừng lại và liên hệ BTC.")}</p>
                  <label data-req htmlFor="receipt" style={sx("display:block;margin-top:16px;font-weight:600")}>{t("Ảnh biên lai chuyển khoản")}</label>
                  <label htmlFor="receipt" style={sx("position:relative;display:flex;align-items:center;flex-wrap:wrap;gap:8px 12px;min-height:52px;margin-top:6px;padding:8px;background:#fff;border:1px dashed #8391A8;border-radius:6px;cursor:pointer")}>
                    <span style={sx("display:inline-flex;align-items:center;min-height:36px;padding:0 14px;background:#0F1A36;color:#fff;border-radius:6px;font-weight:700")}>{t("Chọn tệp")}</span>
                    <span style={sx("color:#3A4663;font-size:14px;overflow-wrap:anywhere")}>{file ? `${file.name} (${Math.ceil(file.size / 1024)} KB)` : t("Ảnh PNG, JPEG hoặc WebP, tối đa 5 MB")}</span>
                    <input
                      id="receipt"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => {
                        const x = e.target.files?.[0] ?? null;
                        const error = x && receiptError(x);
                        setFile(error ? null : x);
                        if (error) e.target.value = "";
                        setErr(error === "size" ? t("Tệp lớn hơn 5 MB, hãy chọn tệp nhỏ hơn.") :
                          error ? t("Biên lai phải là ảnh PNG, JPEG hoặc WebP.") : "");
                      }}
                      style={sx("position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer")}
                    />
                  </label>
                  <label htmlFor="ghichu" style={{ ...labelStyle, marginTop: 14 }}>{t("Ghi chú (không bắt buộc)")}</label>
                  <input id="ghichu" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder={t("Ví dụ: chuyển từ tài khoản của người thân")} style={inputStyle()} />
                  <p style={sx("margin:8px 0 0;font-size:14px;color:#56617A")}>{t("Ban tổ chức đối soát rồi mới duyệt đơn. Trạng thái sẽ báo qua email và hộp thư.")}</p>
                </div>
            </>
          )}

          {needsBank && (
            <Notice tone="warn">
              {t("BTC chưa cung cấp đủ thông tin ngân hàng. Vui lòng chưa chuyển khoản và liên hệ ban tổ chức.")}
              {race.thongTinLienHe && <p>{race.thongTinLienHe}</p>}
              <Back race={race} />
              {order && <Link href="/cua-toi" style={linkOutline}>{t("Đến trang của tôi")}</Link>}
            </Notice>
          )}

          {step === 5 && order && <Done race={race} order={order} picked={picked} />}

          {err && <div style={sx("margin-top:16px")}><Notice>{err}</Notice></div>}

          {step < 5 && (
            <div style={sx("display:flex;flex-wrap:wrap;gap:12px;margin-top:28px;padding-top:20px;border-top:1px solid #E2E8F0")}>
              <button type="button" onClick={next} disabled={busy || needsBank} style={{ ...btnNext, opacity: busy || needsBank ? 0.5 : 1 }}>{busy ? t("Đang xử lý...") : nextLabel}</button>
              {step > 1 && step < 4 && <button type="button" onClick={() => { setErr(""); setStep((step - 1) as Step); }} style={btnBack}>{t("Quay lại")}</button>}
              {step === 4 && !needsBank && <Link href="/cua-toi" style={linkOutline}>{t("Thanh toán sau")}</Link>}
            </div>
          )}
        </div>

        <aside aria-label={t("Tóm tắt đơn")} style={sx("flex:1 1 300px;position:sticky;top:16px;background:#fff;border-radius:6px;box-shadow:inset 0 4px 0 #FF5A1F,inset 0 0 0 1px #E2E8F0;padding:24px")}>
          <h2 style={sx("margin:0;font-weight:800;font-size:17px;line-height:1.3")}>{t("Đơn của bạn")}</h2>
          <div style={sx("margin-top:2px;color:#3A4663")}>{race.tenGiai}</div>
          <dl style={sx("margin:14px 0 0;display:grid;grid-template-columns:auto 1fr;gap:6px 16px;font-size:15px")}>
            <dt style={sx("color:#56617A")}>{t("Cự ly")}</dt><dd style={sx("margin:0;text-align:right;font-weight:600")}>{picked?.tenCuLy ?? ""}</dd>
            <dt style={sx("color:#56617A")}>{t("Ngày chạy")}</dt><dd style={sx("margin:0;text-align:right;font-weight:600")}>{fmtDate(race.thoiGianToChuc)}</dd>
            <dt style={sx("color:#56617A")}>{t("Xuất phát")}</dt><dd style={sx("margin:0;text-align:right;font-weight:600")}>{picked ? firstStart(picked) || t("Chưa công bố") : ""}</dd>
            {(group || order?.tenNhomTuoi) && (<><dt style={sx("color:#56617A")}>{t("Nhóm tuổi")}</dt><dd style={sx("margin:0;text-align:right;font-weight:600")}>{order?.tenNhomTuoi ?? group?.label}</dd></>)}
          </dl>
          <div style={sx("display:flex;justify-content:space-between;align-items:baseline;margin-top:14px;padding-top:14px;border-top:1px solid #E2E8F0")}>
            <span style={sx("font-weight:600")}>{t("Lệ phí")}</span>
            <span style={sx("font-weight:700;font-size:18px;line-height:1.3")}>{fmtMoney(order?.soTienPhaiThu ?? picked?.lePhi)}</span>
          </div>
          {step === 4 && expiresAt && <HoldTimer until={expiresAt} />}
        </aside>
      </div>
    </>
  );
}

function Back({ race }: { race: RaceDetail }) {
  return <Link href={`/giai/${race.maGiai}`} style={sx("display:inline-flex;align-items:center;min-height:44px;font-weight:600")}>{race.tenGiai}</Link>;
}

function Field({ id, label, err, req, children }: { id: string; label: string; err?: string; req?: boolean; children: React.ReactNode }) {
  const { t } = useT();
  return (
    <div>
      <label data-req={req || undefined} htmlFor={id} style={labelStyle}>{t(label)}</label>
      {req && isValidElement(children) ? cloneElement(children as React.ReactElement<Record<string, unknown>>, { "aria-required": true }) : children}
      {err && <p role="alert" style={fieldErr}>{err}</p>}
    </div>
  );
}

function firstStart(d: Distance) {
  const t = d.wave.map((w) => w.scheduledStartTime).filter(Boolean).sort()[0];
  return t ? fmtTime(t) : "";
}

function distNote(d: Distance) {
  const start = firstStart(d);
  return [start && tr("Xuất phát {time}", { time: start }), d.sucChua ? tr("sức chứa {n} suất", { n: d.sucChua.toLocaleString("vi-VN") }) : "", d.tuoiToiThieu ? tr("từ {n} tuổi", { n: d.tuoiToiThieu }) : ""].filter(Boolean).join(", ");
}

const transferNote = (o: Registration, d: Distance | undefined, name: string) => transferCode(o.maDangKy, d?.tenCuLy, name);

function HoldTimer({ until }: { until: string }) {
  const [now, setNow] = useState(() => Date.now());
  const { t } = useT();
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const left = Math.max(0, new Date(until).getTime() - now);
  const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
  return (
    <p role="timer" style={sx(`margin:14px 0 0;padding:10px 12px;border-radius:6px;font-size:14px;font-weight:600;background:${left ? "#FCEFC9" : "#FFE9E1"};color:${left ? "#7A4E00" : "#A8340A"}`)}>
      {left ? <>{t("Suất được giữ thêm")} <span style={sx("font-variant-numeric:tabular-nums;font-weight:800")}>{m}:{String(s).padStart(2, "0")}</span></> : t("Hết thời gian giữ chỗ. Hãy đăng ký lại.")}
    </p>
  );
}

function Done({ race, order, picked }: { race: RaceDetail; order: Registration; picked: Distance | undefined }) {
  const [code, bg, fg, body] = orderState(order);
  const { t } = useT();
  return (
    <>
      <div className="fade-up" style={sx("position:relative;max-width:560px;background:#fff;border:1px solid #E2E8F0;border-radius:8px;overflow:hidden")}>
        <div style={sx("padding:14px 28px;background:#FF5A1F;font-variant-numeric:tabular-nums;font-size:13px;font-weight:700;text-transform:uppercase")}>{race.tenGiai} · {picked?.tenCuLy}</div>
        <div style={sx("padding:20px 28px 16px")}>
          <div style={sx(`font-weight:800;font-size:56px;line-height:1;color:${order.soBib ? "#0F1A36" : "#8391A8"}`)}>BIB {order.soBib ?? "?"}</div>
          <p style={sx("margin:8px 0 0;text-wrap:pretty")}>{order.soBib ? t("Mang QR trong Trang của tôi đến quầy để nhận race-kit.") : t("Số BIB và QR sẽ hiện sau khi ban tổ chức duyệt đơn của bạn.")}</p>
        </div>
        <div style={sx("border-top:2px dashed #CBD5E1;margin:0 16px")} />
        <div style={sx("display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center;padding:14px 28px 18px")}>
          <span style={sx(`font-variant-numeric:tabular-nums;font-size:13px;font-weight:700;padding:5px 8px;background:${bg};color:${fg};border-radius:4px`)}>{code}</span>
          <span style={sx("color:#3A4663")}>{body}</span>
        </div>
      </div>
      <div style={sx("display:flex;flex-wrap:wrap;gap:10px;margin-top:12px")}>
        <Link href="/cua-toi" style={linkOrange}>{t("Đến trang của tôi")}</Link>
        <Link href={`/giai/${race.maGiai}`} style={linkOutline}>{t("Về trang giải")}</Link>
      </div>
    </>
  );
}

/** Lỗi API thành câu dễ hiểu, kèm hướng xử lý. */
function explain(e: unknown, maGiai: string): React.ReactNode {
  if (!(e instanceof ApiError)) return errorText(e);
  switch (e.code) {
    case "ALREADY_REGISTERED":
      return <>{tr("Bạn đã có đơn cho cự ly này.")} <Link href="/cua-toi" style={sx("font-weight:700")}>{tr("Xem trong Trang của tôi")}</Link>.</>;
    case "DISTANCE_FULL":
      return tr("Cự ly này vừa hết chỗ. Hãy chọn cự ly khác.");
    case "REGISTRATION_CLOSED":
      return tr("Giải chưa mở hoặc đã hết hạn đăng ký.");
    case "RULES_VERSION_CHANGED":
      return <>{tr("Điều lệ vừa được cập nhật.")} <a href={`/giai/${maGiai}/dang-ky`} style={sx("font-weight:700")}>{tr("Tải lại trang")}</a> {tr("để đọc phiên bản mới.")}</>;
    case "HOLD_NOT_ACTIVE":
      return tr("Hết thời gian giữ chỗ hoặc đơn đang chờ đối soát. Hãy đăng ký lại.");
    case "ORDER_NOT_PAYABLE":
      return tr("Đơn này không còn thanh toán được.");
    case "CONFLICT_OF_INTEREST_PTCM":
      return tr("Bạn đang là Phụ trách chuyên môn của giải này nên không thể thi đấu.");
  }
  return e.message;
}
