"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { fieldErr, inputStyle, labelStyle } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { DISPUTE_LOOK, DISPUTE_TYPES, stamp, useDispute, type DisputeItem } from "@/lib/ops";
import { sx } from "@/lib/sx";
import { tr, useT } from "@/lib/i18n";

const MAX_FILES = 5;
const MAX_BYTES = 25 * 1024 * 1024;
/** Định dạng back-end chấp nhận (kiểm tra cả nội dung tệp). */
const ACCEPT = ".png,.jpg,.jpeg,.webp,.heic,.pdf,.mp4,.mov,.webm,.txt,.csv,.log";
const btn = sx("display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;background:#0F1A36;color:#fff;border:none;border-radius:6px;font-weight:700;cursor:pointer");
const btnLine = sx("display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;background:#fff;color:#0F1A36;border:1.5px solid #0F1A36;border-radius:6px;font:inherit;font-weight:700;cursor:pointer");

function pickFiles(list: FileList | null, setErr: (s: string) => void): File[] {
  const files = Array.from(list ?? []);
  if (files.length > MAX_FILES) {
    setErr(tr("Chỉ gửi tối đa {n} tệp.", { n: MAX_FILES }));
    return files.slice(0, MAX_FILES);
  }
  if (files.reduce((n, f) => n + f.size, 0) > MAX_BYTES) {
    setErr(tr("Tổng dung lượng mỗi lần gửi tối đa 25 MB."));
    return [];
  }
  setErr("");
  return files;
}

/** API-72: VĐV gửi khiếu nại về một kết quả đã công bố. */
export function DisputeForm({ maKQ, onClose }: { maKQ: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { t } = useT();
  const [type, setType] = useState(DISPUTE_TYPES[0]);
  const [moTa, setMoTa] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  async function send() {
    setBusy(true);
    setErr("");
    try {
      const fd = new FormData();
      fd.append("maKQ_VDV", maKQ);
      fd.append("loaiKhieuNai", type);
      fd.append("moTa", moTa.trim());
      files.forEach((f) => fd.append("tepMinhChungs[]", f));
      await api("/runner/disputes", { method: "POST", body: fd });
      setDone(true);
      qc.invalidateQueries({ queryKey: ["my-disputes"] });
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  if (done)
    return (
      <div role="status" style={sx("margin-top:12px;padding:14px 16px;background:#D6F5F0;color:#00695E;border-radius:6px;font-weight:600")}>
        {t("Đã gửi khiếu nại. Ban tổ chức sẽ phản hồi trong mục Khiếu nại của tôi bên dưới và qua thông báo.")}
      </div>
    );
  return (
    <form onSubmit={(e) => { e.preventDefault(); send(); }} style={sx("margin-top:14px;padding:16px;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:6px")}>
      <label data-req htmlFor={`kn-type-${maKQ}`} style={labelStyle}>{t("Vấn đề")}</label>
      <select id={`kn-type-${maKQ}`} value={type} onChange={(e) => setType(e.target.value)} style={inputStyle()}>
        {DISPUTE_TYPES.map((x) => <option key={x} value={x}>{t(x)}</option>)}
      </select>
      <label data-req htmlFor={`kn-mota-${maKQ}`} style={sx("display:block;font-weight:600;font-size:14px;margin:12px 0 6px")}>{t("Mô tả cụ thể")}</label>
      <textarea id={`kn-mota-${maKQ}`} rows={4} value={moTa} onChange={(e) => setMoTa(e.target.value)} placeholder={t("Ví dụ: tôi qua CP2 lúc khoảng 05:58 nhưng kết quả báo thiếu mốc.")}
        style={sx("width:100%;padding:10px 12px;border:1px solid #8391A8;border-radius:6px;font:inherit;resize:vertical")} />
      <label htmlFor={`kn-file-${maKQ}`} style={sx("display:block;font-weight:600;font-size:14px;margin:12px 0 6px")}>{t("Minh chứng (ảnh, video, tệp đồng hồ; tối đa 5 tệp, tổng 25 MB)")}</label>
      <input id={`kn-file-${maKQ}`} type="file" multiple accept={ACCEPT} onChange={(e) => setFiles(pickFiles(e.target.files, setErr))} style={sx("display:block;min-height:44px")} />
      {files.length > 0 && <p style={sx("margin:4px 0 0;font-size:13px;color:#3A4663")}>{files.map((f) => f.name).join(", ")}</p>}
      {err && <p role="alert" style={fieldErr}>{err}</p>}
      <div style={sx("display:flex;flex-wrap:wrap;gap:8px;margin-top:14px")}>
        <button type="submit" disabled={busy || moTa.trim().length < 5} style={sx(`display:inline-flex;align-items:center;min-height:44px;padding:0 18px;background:${moTa.trim().length < 5 ? "#EEF2F7" : "#FF5A1F"};color:#0F1A36;border:none;border-radius:6px;font-weight:800;cursor:pointer`)}>
          {busy ? t("Đang gửi...") : t("Gửi khiếu nại")}
        </button>
        <button type="button" onClick={onClose} style={btnLine}>{t("Hủy")}</button>
      </div>
    </form>
  );
}

/** API-74 (VĐV chỉ thấy khiếu nại của mình), API-75 chi tiết, API-73 bổ sung. */
export function MyDisputes({ resultName }: { resultName: (maKQ?: string) => string | undefined }) {
  const q = useQuery({ queryKey: ["my-disputes"], queryFn: ({ signal }) => api<{ items: DisputeItem[] }>("/disputes", { query: { limit: 50 }, signal }) });
  const [open, setOpen] = useState<string>();
  const { t } = useT();
  const items = q.data?.items ?? [];
  if (!items.length) return null;
  return (
    <section aria-label={t("Khiếu nại của tôi")} style={sx("margin-top:28px")}>
      <h2 style={sx("margin:0 0 6px;font-size:20px;font-weight:800")}>{t("Khiếu nại của tôi")}</h2>
      <ul style={sx("list-style:none;margin:0;padding:0")}>
        {items.map((k) => {
          const lk = DISPUTE_LOOK[k.ttXuLy] ?? [k.ttXuLy, "#EEF2F7", "#3A4663"];
          const on = open === k.maKhieuNai;
          return (
            <li key={k.maKhieuNai} style={sx("border-bottom:1px solid #E2E8F0")}>
              <button type="button" aria-expanded={on} onClick={() => setOpen(on ? undefined : k.maKhieuNai)}
                style={sx("display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;width:100%;min-height:52px;padding:10px 0;background:none;border:none;font:inherit;text-align:left;cursor:pointer;color:#0F1A36")}>
                <span style={sx("font-weight:700;flex:1 1 240px")}>{t(k.loaiKhieuNai)}</span>
                <span style={sx("font-size:13px;color:#56617A")}>{t("Gửi {time}", { time: stamp(k.createdAt) })}</span>
                <span style={sx(`font-size:12px;font-weight:800;padding:3px 8px;border-radius:4px;background:${lk[1]};color:${lk[2]}`)}>{t(lk[0])}</span>
              </button>
              {on && <MyDispute id={k.maKhieuNai} resultName={resultName} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function MyDispute({ id, resultName }: { id: string; resultName: (maKQ?: string) => string | undefined }) {
  const qc = useQueryClient();
  const d = useDispute(id);
  const { t } = useT();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const [busy, setBusy] = useState(false);
  if (!d.data) return <p style={sx("margin:0 0 12px;color:#56617A")}>{d.isError ? errorText(d.error) : t("Đang tải...")}</p>;
  const k = d.data;
  async function supplement() {
    setBusy(true);
    setErr("");
    try {
      const fd = new FormData();
      if (text.trim()) fd.append("moTaBoSung", text.trim());
      files.forEach((f) => fd.append("tepMinhChungs[]", f));
      await api(`/runner/disputes/${id}/supplement`, { method: "POST", body: fd });
      setOk(t("Đã gửi bổ sung. Khiếu nại quay lại hàng chờ xử lý."));
      setText("");
      setFiles([]);
      qc.invalidateQueries({ queryKey: ["dispute", id] });
      qc.invalidateQueries({ queryKey: ["my-disputes"] });
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div style={sx("padding:0 0 16px;max-width:720px")}>
      {resultName(k.maKQ_VDV) && <p style={sx("margin:0 0 6px;font-size:14px;color:#3A4663")}>{t("Về kết quả: {name}", { name: resultName(k.maKQ_VDV) ?? "" })}</p>}
      {k.moTa && <p style={sx("margin:0;white-space:pre-wrap")}>{k.moTa}</p>}
      {k.tepMinhChungs.length > 0 && (
        <p style={sx("margin:8px 0 0;font-size:14px")}>{t("Minh chứng:")} {k.tepMinhChungs.map((f, i) => (
          <span key={i}>{i > 0 && ", "}{f.signedUrl ? <a href={f.signedUrl} target="_blank" rel="noreferrer">{f.tenTep ?? t("Tệp {n}", { n: i + 1 })}</a> : f.tenTep ?? t("Tệp {n}", { n: i + 1 })}</span>
        ))}</p>
      )}
      {k.lyDoQuyetDinh && <p style={sx("margin:10px 0 0;padding:10px 12px;background:#F1F5F9;border-left:3px solid #0F1A36")}><strong>{t("Phản hồi của ban tổ chức:")}</strong> {k.lyDoQuyetDinh}</p>}
      {k.ttXuLy === "NEED_INFO" && (
        <div style={sx("margin-top:12px;padding:14px;background:#E2EAFB;border-radius:6px")}>
          <p style={sx("margin:0 0 8px;font-weight:700;color:#123F8C")}>{k.hanBoSung ? t("Ban tổ chức cần bạn bổ sung trước {time}. Quá hạn, khiếu nại sẽ tự đóng.", { time: stamp(k.hanBoSung) }) : t("Ban tổ chức cần bạn bổ sung. Quá hạn, khiếu nại sẽ tự đóng.")}</p>
          <label data-req htmlFor={`bs-${id}`} style={labelStyle}>{t("Thông tin bổ sung")}</label>
          <textarea id={`bs-${id}`} rows={3} value={text} onChange={(e) => setText(e.target.value)} style={sx("width:100%;padding:10px 12px;border:1px solid #8391A8;border-radius:6px;font:inherit;resize:vertical")} />
          <label htmlFor={`bsf-${id}`} style={sx("display:block;font-weight:600;font-size:14px;margin:10px 0 6px")}>{t("Tệp minh chứng thêm")}</label>
          <input id={`bsf-${id}`} type="file" multiple accept={ACCEPT} onChange={(e) => setFiles(pickFiles(e.target.files, setErr))} style={sx("display:block;min-height:44px")} />
          <button type="button" disabled={busy || (!text.trim() && !files.length)} onClick={supplement} style={{ ...btn, marginTop: 10 }}>{busy ? t("Đang gửi...") : t("Gửi bổ sung")}</button>
        </div>
      )}
      {k.ttXuLy === "PENDING_CORRECTION" && <p style={sx("margin:10px 0 0;color:#7A4E00;font-weight:600")}>{t("Khiếu nại đã được chấp nhận. Ban tổ chức đang hiệu chỉnh kết quả.")}</p>}
      {err && <p role="alert" style={fieldErr}>{err}</p>}
      {ok && <p role="status" style={sx("margin:8px 0 0;color:#00695E;font-weight:600")}>{ok}</p>}
    </div>
  );
}
