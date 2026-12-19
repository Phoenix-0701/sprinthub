"use client";

import { inp, lbl } from "@/components/AdminShell";
import { CORRECTION_LABEL, isoToLocal, localToIso, type Change, type CorrectionAction } from "@/lib/ops";
import type { Distance } from "@/lib/races";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

export const ACTIONS = Object.keys(CORRECTION_LABEL) as CorrectionAction[];
export const FIELDS: Record<CorrectionAction, (keyof Change)[]> = {
  SUPPLEMENT_STATION_TIME: ["maDangKy", "maTram", "timestampMoi"],
  UPDATE_STATION_TIME: ["maDangKy", "maTram", "timestampMoi"],
  UPDATE_COMPETITION_STATUS: ["maDangKy", "ttThiDauMoi"],
  UPDATE_GUN_START: ["maWave", "gunStartTimeMoi"],
  UPDATE_CLASSIFICATION: ["maDangKy", "gioiTinhPhanHangMoi"],
  SWAP_OR_REBIND_CHIP_BIB: ["maDangKyA", "maChipMoiA", "maDangKyB", "maChipMoiB"],
};
export type RosterLite = { maDangKy: string; soBib: string | null; hoTen?: string };

export const changeReady = (action: CorrectionAction, c: Partial<Change>) => FIELDS[action].every((k) => !!c[k]);

/** Đổi dữ liệu trong form (giờ địa phương) sang thân yêu cầu `thayDoi` / `duLieuDeXuatSua`. */
export function toThayDoi(action: CorrectionAction, c: Partial<Change>) {
  const out: Record<string, string> = { action };
  const keys = [...FIELDS[action], ...(action === "UPDATE_CLASSIFICATION" && c.maNhomTuoiMoi ? (["maNhomTuoiMoi"] as const) : [])];
  for (const k of keys) {
    const v = c[k] as string;
    out[k] = k === "timestampMoi" || k === "gunStartTimeMoi" ? localToIso(v) : v;
  }
  return out as unknown as Change;
}

/** Ngược lại: đề xuất đã lưu (giờ ISO) sang giá trị cho form. */
export function fromChange(x: Change | null | undefined): Partial<Change> {
  if (!x) return {};
  return { ...x, timestampMoi: x.timestampMoi ? isoToLocal(x.timestampMoi) : undefined, gunStartTimeMoi: x.gunStartTimeMoi ? isoToLocal(x.gunStartTimeMoi) : undefined };
}

/** Các ô nhập cho một thay đổi kết quả (API-76 đề xuất, API-77 hiệu chỉnh). */
export function ChangeFields({ d, roster, action, setAction, c, set }: {
  d: Distance; roster: RosterLite[]; action: CorrectionAction; setAction: (a: CorrectionAction) => void; c: Partial<Change>; set: (k: keyof Change, v: string) => void;
}) {
  const { t } = useT();
  const need = FIELDS[action];
  const stations = [...d.tram].sort((x, y) => x.sequenceOrder - y.sequenceOrder);
  const runners = [...roster].sort((x, y) => (x.soBib ?? "").localeCompare(y.soBib ?? "", undefined, { numeric: true }));
  const who = (k: "maDangKy" | "maDangKyA" | "maDangKyB", label: string) => (
    <div>
      <label htmlFor={k} style={lbl}>{t(label)}</label>
      <select id={k} value={(c[k] as string) ?? ""} onChange={(e) => set(k, e.target.value)} style={inp()}>
        <option value="">{t("Chọn VĐV")}</option>
        {runners.map((x) => <option key={x.maDangKy} value={x.maDangKy}>{x.soBib ?? "–"} · {x.hoTen ?? ""}</option>)}
      </select>
    </div>
  );
  return (
    <div style={sx("display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-top:14px")}>
      <div>
        <label htmlFor="act" style={lbl}>{t("Loại thay đổi")}</label>
        <select id="act" value={action} onChange={(e) => setAction(e.target.value as CorrectionAction)} style={inp()}>
          {ACTIONS.map((x) => <option key={x} value={x}>{t(CORRECTION_LABEL[x])}</option>)}
        </select>
      </div>
      {need.includes("maDangKy") && who("maDangKy", "VĐV")}
      {need.includes("maTram") && (
        <div>
          <label htmlFor="ct" style={lbl}>{t("Trạm")}</label>
          <select id="ct" value={c.maTram ?? ""} onChange={(e) => set("maTram", e.target.value)} style={inp()}>
            <option value="">{t("Chọn trạm")}</option>
            {stations.map((x) => <option key={x.id} value={x.id}>{x.name ?? t("Trạm")}</option>)}
          </select>
        </div>
      )}
      {need.includes("timestampMoi") && (
        <div><label htmlFor="cts" style={lbl}>{t("Giờ qua trạm mới")}</label><input id="cts" type="datetime-local" step={1} value={c.timestampMoi ?? ""} onChange={(e) => set("timestampMoi", e.target.value)} style={inp()} /></div>
      )}
      {need.includes("ttThiDauMoi") && (
        <div>
          <label htmlFor="ctt" style={lbl}>{t("Trạng thái mới")}</label>
          <select id="ctt" value={c.ttThiDauMoi ?? ""} onChange={(e) => set("ttThiDauMoi", e.target.value)} style={inp()}>
            <option value="">{t("Chọn")}</option>
            <option value="FINISHED">{t("Về đích")}</option><option value="DNS">DNS</option><option value="DNF">DNF</option><option value="DSQ">DSQ</option><option value="WAVE_CANCELED">{t("Wave hủy")}</option>
          </select>
        </div>
      )}
      {need.includes("maWave") && (
        <div>
          <label htmlFor="cw" style={lbl}>Wave</label>
          <select id="cw" value={c.maWave ?? ""} onChange={(e) => { set("maWave", e.target.value); const w = d.wave.find((x) => x.id === e.target.value); if (w?.gunStartTime) set("gunStartTimeMoi", isoToLocal(w.gunStartTime)); }} style={inp()}>
            <option value="">{t("Chọn wave")}</option>
            {d.wave.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </div>
      )}
      {need.includes("gunStartTimeMoi") && (
        <div><label htmlFor="cg" style={lbl}>{t("Giờ súng mới")}</label><input id="cg" type="datetime-local" step={1} value={c.gunStartTimeMoi ?? ""} onChange={(e) => set("gunStartTimeMoi", e.target.value)} style={inp()} /></div>
      )}
      {need.includes("gioiTinhPhanHangMoi") && (
        <>
          <div>
            <label htmlFor="cgt" style={lbl}>{t("Giới tính phân hạng")}</label>
            <select id="cgt" value={c.gioiTinhPhanHangMoi ?? ""} onChange={(e) => set("gioiTinhPhanHangMoi", e.target.value)} style={inp()}>
              <option value="">{t("Chọn")}</option><option value="MALE">{t("Nam")}</option><option value="FEMALE">{t("Nữ")}</option>
            </select>
          </div>
          <div>
            <label htmlFor="cnt" style={lbl}>{t("Nhóm tuổi (tùy chọn)")}</label>
            <select id="cnt" value={c.maNhomTuoiMoi ?? ""} onChange={(e) => set("maNhomTuoiMoi", e.target.value)} style={inp()}>
              <option value="">{t("Giữ nguyên")}</option>
              {d.nhomTuoi.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
            </select>
          </div>
        </>
      )}
      {need.includes("maDangKyA") && (
        <>
          {who("maDangKyA", "VĐV thứ nhất")}
          <div><label htmlFor="cca" style={lbl}>{t("Chip mới của VĐV thứ nhất")}</label><input id="cca" value={c.maChipMoiA ?? ""} onChange={(e) => set("maChipMoiA", e.target.value)} style={inp()} /></div>
          {who("maDangKyB", "VĐV thứ hai")}
          <div><label htmlFor="ccb" style={lbl}>{t("Chip mới của VĐV thứ hai")}</label><input id="ccb" value={c.maChipMoiB ?? ""} onChange={(e) => set("maChipMoiB", e.target.value)} style={inp()} /></div>
        </>
      )}
    </div>
  );
}
