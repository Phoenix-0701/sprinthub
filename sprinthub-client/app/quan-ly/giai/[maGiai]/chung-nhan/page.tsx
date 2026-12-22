"use client";

import { useParams } from "next/navigation";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import AdminShell, { H1, H2, btnL, btnN, btnO, lbl, tag } from "@/components/AdminShell";
import { ErrorState, Notice, RowSkeleton } from "@/components/ui";
import { api, apiBlob, errorText, saveBlob } from "@/lib/api";
import { stamp, useAccess, useOpsRace } from "@/lib/ops";
import type { Distance } from "@/lib/races";
import { useT } from "@/lib/i18n";
import { mx, sx } from "@/lib/sx";

/* Trang A4 ngang theo point (pdfkit): 842 × 595, gốc ở góc trên trái, chữ canh trái. */
const W = 842, H = 595;
type Key = "fullName" | "bib" | "raceName" | "eventDate" | "distance" | "gunTime" | "chipTime" | "pace" | "version" | "genderRank" | "ageGroupRank";
type Field = { key: Key; x: number; y: number; fontSize: number; on: boolean };
const LABEL: Record<Key, string> = {
  fullName: "Họ tên VĐV", raceName: "Tên giải", bib: "Số BIB", eventDate: "Ngày thi đấu", distance: "Cự ly", gunTime: "Gun Time",
  chipTime: "Chip Time", pace: "Pace", version: "Phiên bản kết quả", genderRank: "Hạng theo giới tính", ageGroupRank: "Hạng nhóm tuổi",
};
/** Tiền tố back-end in kèm giá trị (giữ tiếng Việt để khớp PDF máy chủ in ra), và dữ liệu mẫu (giống bản xem trước PDF). */
const PREFIX: Record<Key, string> = { fullName: "", raceName: "", bib: "BIB ", eventDate: "Ngày ", distance: "Cự ly ", gunTime: "Gun Time ", chipTime: "Chip Time ", pace: "Pace ", genderRank: "Hạng giới tính ", ageGroupRank: "Hạng nhóm tuổi ", version: "Phiên bản " };
const SAMPLE: Record<Key, string> = { fullName: "Nguyễn Minh An", bib: "105", raceName: "SprintHub Run", eventDate: "01/12/2026", distance: "10 km", gunTime: "00:51:05", chipTime: "00:50:12", pace: "5:01 /km", genderRank: "2", ageGroupRank: "1", version: "v1" };
const OPTIONAL: Key[] = ["genderRank", "ageGroupRank"];
const DEFAULT: Field[] = [
  { key: "raceName", x: 70, y: 70, fontSize: 22, on: true },
  { key: "eventDate", x: 70, y: 102, fontSize: 13, on: true },
  { key: "fullName", x: 70, y: 220, fontSize: 36, on: true },
  { key: "distance", x: 70, y: 280, fontSize: 16, on: true },
  { key: "bib", x: 70, y: 380, fontSize: 14, on: true },
  { key: "gunTime", x: 230, y: 380, fontSize: 14, on: true },
  { key: "chipTime", x: 430, y: 380, fontSize: 14, on: true },
  { key: "pace", x: 630, y: 380, fontSize: 14, on: true },
  { key: "genderRank", x: 230, y: 410, fontSize: 12, on: true },
  { key: "ageGroupRank", x: 430, y: 410, fontSize: 12, on: true },
  { key: "version", x: 70, y: 520, fontSize: 10, on: true },
];

export default function Page() {
  const { maGiai } = useParams<{ maGiai: string }>();
  const { t } = useT();
  const acc = useAccess(maGiai);
  const race = useOpsRace(maGiai, acc?.role);
  return (
    <AdminShell maGiai={maGiai} active="cert">
      <h1 style={H1}>{t("Mẫu chứng nhận")}</h1>
      {race.isPending && <RowSkeleton n={3} />}
      {race.isError && <ErrorState error={race.error} onRetry={() => race.refetch()} />}
      {acc && acc.role !== "org" && <div style={sx("margin-top:12px")}><Notice tone="info">{t("Chỉ Ban tổ chức mới quản lý mẫu chứng nhận.")}</Notice></div>}
      {acc?.role === "org" && race.data && <Editor maGiai={maGiai} name={race.data.tenGiai} dists={race.data.cuLy.filter((d) => !d.huyLuc)} />}
    </AdminShell>
  );
}

/** Nền mặc định theo nhận diện: nền kem, viền navy, dải cam, vạch ca rô ở chân. */
function defaultBackground(): Promise<Blob> {
  const c = document.createElement("canvas");
  c.width = W * 2;
  c.height = H * 2;
  const g = c.getContext("2d")!;
  g.scale(2, 2);
  g.fillStyle = "#FBF7F0";
  g.fillRect(0, 0, W, H);
  g.fillStyle = "#0F1A36";
  g.fillRect(0, 0, W, 14);
  g.fillRect(0, H - 40, W, 40);
  g.fillStyle = "#FF5A1F";
  g.fillRect(0, 14, W, 6);
  g.fillRect(40, 150, 120, 6);
  for (let i = 0; i < W / 10; i++) {
    g.fillStyle = i % 2 ? "#fff" : "#0F1A36";
    g.fillRect(i * 10, H - 50, 10, 5);
    g.fillStyle = i % 2 ? "#0F1A36" : "#fff";
    g.fillRect(i * 10, H - 45, 10, 5);
  }
  g.strokeStyle = "#0F1A36";
  g.lineWidth = 1.5;
  g.strokeRect(24, 34, W - 48, H - 96);
  g.fillStyle = "#0F1A36";
  // Canvas cần tên phông thật, lấy từ biến --font-display của next/font.
  const fam = getComputedStyle(document.documentElement).getPropertyValue("--font-display").trim() || "'Barlow Condensed'";
  g.font = `800 15px ${fam}, sans-serif`;
  // Chữ in lên ảnh nền gửi cho VĐV, giữ tiếng Việt như PDF máy chủ.
  g.fillText("CHỨNG NHẬN HOÀN THÀNH", 70, 170);
  return new Promise((ok) => c.toBlob((b) => ok(b!), "image/png"));
}

function Editor({ maGiai, name, dists }: { maGiai: string; name: string; dists: Distance[] }) {
  const { t } = useT();
  const [fields, setFields] = useState<Field[]>(DEFAULT);
  const [bg, setBg] = useState<Blob>();
  const [bgUrl, setBgUrl] = useState<string>();
  const [sel, setSel] = useState<Key>("fullName");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const [saved, setSaved] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ key: Key; dx: number; dy: number } | null>(null);

  const [loaded, setLoaded] = useState("");
  useEffect(() => {
    // API-98/99: mở lại mẫu đã lưu; chưa có mẫu thì dùng bố cục và nền mặc định.
    let alive = true;
    (async () => {
      try {
        const tpl = await api<{ layout: { fields: { key: Key; x: number; y: number; fontSize?: number }[] } | null; updatedAt: string | null }>(`/organizer/races/${maGiai}/certificate-template`);
        if (tpl.layout?.fields?.length) {
          const img = await apiBlob(`/organizer/races/${maGiai}/certificate-template/background`);
          if (!alive) return;
          setFields(DEFAULT.map((d) => {
            const f = tpl.layout!.fields.find((x) => x.key === d.key);
            return f ? { ...d, x: f.x, y: f.y, fontSize: f.fontSize ?? d.fontSize, on: true } : { ...d, on: !OPTIONAL.includes(d.key) };
          }));
          setBackground(img);
          setSaved(true);
          setLoaded(tpl.updatedAt ?? "");
          return;
        }
      } catch {
        /* chưa có mẫu hoặc lỗi mạng: dùng mặc định */
      }
      const b = await defaultBackground();
      if (alive) setBackground(b);
    })();
    return () => { alive = false; };
  }, [maGiai]);
  useEffect(() => () => { if (bgUrl) URL.revokeObjectURL(bgUrl); }, [bgUrl]);
  function setBackground(b: Blob) {
    setBg(b);
    setBgUrl(URL.createObjectURL(b));
  }
  const upd = (key: Key, patch: Partial<Field>) => setFields((fs) => fs.map((f) => (f.key === key ? { ...f, ...patch } : f)));
  const scale = () => (box.current ? box.current.clientWidth / W : 1);
  function onDown(e: React.PointerEvent, f: Field) {
    const r = box.current!.getBoundingClientRect(), s = scale();
    drag.current = { key: f.key, dx: (e.clientX - r.left) / s - f.x, dy: (e.clientY - r.top) / s - f.y };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setSel(f.key);
  }
  function onMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const r = box.current!.getBoundingClientRect(), s = scale();
    const x = Math.round(Math.min(800, Math.max(0, (e.clientX - r.left) / s - d.dx)));
    const y = Math.round(Math.min(545, Math.max(0, (e.clientY - r.top) / s - d.dy)));
    upd(d.key, { x, y });
  }
  function onKey(e: React.KeyboardEvent, f: Field) {
    const step = e.shiftKey ? 10 : 2;
    const m: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const v = m[e.key];
    if (!v) return;
    e.preventDefault();
    upd(f.key, { x: Math.min(800, Math.max(0, f.x + v[0])), y: Math.min(545, Math.max(0, f.y + v[1])) });
  }
  const layoutJson = () => JSON.stringify({ fields: fields.filter((f) => f.on).map(({ key, x, y, fontSize }) => ({ key, x, y, fontSize })) });
  async function save() {
    if (!bg) return;
    setBusy("save");
    setErr("");
    setOk("");
    try {
      const fd = new FormData();
      fd.append("backgroundImage", bg, bg instanceof File ? bg.name : "nen-chung-nhan.png");
      fd.append("layoutConfigJson", layoutJson());
      await api(`/organizer/races/${maGiai}/certificate-template`, { method: "PUT", body: fd });
      setSaved(true);
      setOk(t("Đã lưu mẫu chứng nhận cho cả giải."));
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy("");
    }
  }
  async function preview() {
    setBusy("preview");
    setErr("");
    try {
      const b = await apiBlob(`/organizer/races/${maGiai}/certificate-template/preview`);
      const url = URL.createObjectURL(b);
      if (!window.open(url, "_blank")) saveBlob(b, "xem-truoc-chung-nhan.pdf");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy("");
    }
  }
  const cur = fields.find((f) => f.key === sel)!;
  return (
    <div style={sx("display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:16px;margin-top:18px;align-items:start")}>
      <section aria-label={t("Xem trước chứng nhận")} style={sx("grid-column:1/-1;background:#fff;border:1px solid #DCE3EC;padding:16px;min-width:0")}>
        <div ref={box} onPointerMove={onMove} onPointerUp={() => (drag.current = null)}
          style={sx(`position:relative;width:100%;max-width:980px;aspect-ratio:${W}/${H};margin:0 auto;background:#FBF7F0 center/100% 100% no-repeat;${bgUrl ? `background-image:url(${bgUrl})` : ""};box-shadow:0 1px 6px rgba(15,26,54,.18);overflow:hidden;container-type:inline-size;touch-action:none`)}>
          {fields.filter((f) => f.on).map((f) => (
            <button key={f.key} type="button" aria-label={t("{ten}: x {x}, y {y}. Dùng phím mũi tên để dời.", { ten: t(LABEL[f.key]), x: f.x, y: f.y })}
              onPointerDown={(e) => onDown(e, f)} onKeyDown={(e) => onKey(e, f)} onFocus={() => setSel(f.key)}
              style={sx(`position:absolute;left:${(f.x / W) * 100}%;top:${(f.y / H) * 100}%;padding:0;background:none;border:1px dashed ${sel === f.key ? "#FF5A1F" : "transparent"};color:#0F1A36;font:inherit;font-weight:${f.key === "fullName" || f.key === "raceName" ? 700 : 500};font-size:${(f.fontSize / W) * 100}cqw;line-height:1.15;white-space:nowrap;cursor:move;text-align:left`)}>
              {PREFIX[f.key]}{f.key === "raceName" ? name : SAMPLE[f.key]}
            </button>
          ))}
        </div>
        <p style={sx("margin:10px auto 0;max-width:980px;font-size:13px;color:#56617A")}>{t("Kéo từng dòng để đặt vị trí (hoặc chọn rồi dùng phím mũi tên). Dữ liệu mẫu của một VĐV; họ tên, thời gian, thứ hạng tự điền theo phiên bản kết quả hiện hành khi tạo hàng loạt. Bản PDF thật dùng phông của máy chủ nên có thể lệch nhẹ, hãy bấm Xem trước PDF sau khi lưu.")}</p>
      </section>

      <aside aria-label={t("Tùy chỉnh mẫu")} style={sx("background:#fff;border:1px solid #DCE3EC;padding:18px;min-width:0")}>
        <h2 style={H2}>{t("Nền")}</h2>
        <label htmlFor="anh" style={sx("display:flex;flex-direction:column;gap:2px;padding:14px;border:1.5px dashed #8391A8;cursor:pointer")}>
          <span style={sx("font-weight:700")}>{t("Chọn ảnh nền")}</span>
          <span style={sx("font-size:13px;color:#56617A")}>{t("PNG hoặc JPG, tối đa 5 MB, tỷ lệ A4 ngang. Đang dùng {ten}.", { ten: bg instanceof File ? bg.name : t("nền mặc định SprintHub") })}</span>
          <input id="anh" type="file" accept="image/png,image/jpeg" style={sx("position:absolute;left:-9999px")} onChange={(e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            if (f.size > 5 * 1024 * 1024) return setErr(t("Ảnh nền tối đa 5 MB."));
            setErr("");
            setBackground(f);
          }} />
        </label>
        {bg instanceof File && <button type="button" style={mx(btnL, "margin-top:8px")} onClick={() => defaultBackground().then(setBackground)}>{t("Dùng lại nền mặc định")}</button>}

        <h2 style={mx(H2, "margin-top:20px")}>{t("Thông tin hiển thị")}</h2>
        <ul style={sx("list-style:none;margin:0;padding:0")}>
          {fields.map((f) => (
            <li key={f.key} style={sx(`display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:44px;border-bottom:1px solid #EEF2F7;${sel === f.key ? "background:#FFF4EE" : ""}`)}>
              <button type="button" onClick={() => setSel(f.key)} style={sx("flex:1;min-height:44px;padding:0 6px;background:none;border:none;font:inherit;text-align:left;cursor:pointer;color:#0F1A36")}>{t(LABEL[f.key])}</button>
              {OPTIONAL.includes(f.key) ? (
                <input type="checkbox" aria-label={t("Hiện {ten}", { ten: t(LABEL[f.key]) })} checked={f.on} onChange={(e) => upd(f.key, { on: e.target.checked })} style={sx("width:20px;height:20px")} />
              ) : <span style={sx("font-size:12px;color:#56617A")}>{t("Bắt buộc")}</span>}
            </li>
          ))}
        </ul>
        <fieldset style={sx("border:none;margin:14px 0 0;padding:0")}>
          <legend style={sx("font-weight:800;margin-bottom:6px")}>{t(LABEL[cur.key])}</legend>
          <div style={sx("display:grid;grid-template-columns:repeat(3,1fr);gap:8px")}>
            {(["x", "y", "fontSize"] as const).map((k) => (
              <div key={k}>
                <label htmlFor={`f-${k}`} style={lbl}>{k === "fontSize" ? t("Cỡ chữ") : k.toUpperCase()}</label>
                <input id={`f-${k}`} type="number" min={k === "fontSize" ? 8 : 0} max={k === "x" ? 800 : k === "y" ? 545 : 36} value={cur[k]}
                  onChange={(e) => upd(cur.key, { [k]: Math.min(k === "x" ? 800 : k === "y" ? 545 : 36, Math.max(k === "fontSize" ? 8 : 0, Number(e.target.value) || 0)) })}
                  style={sx("width:100%;height:44px;padding:0 8px;border:1px solid #8391A8;border-radius:0;font:inherit")} />
              </div>
            ))}
          </div>
        </fieldset>
        <div style={sx("display:flex;flex-wrap:wrap;gap:8px;margin-top:16px")}>
          <button type="button" style={btnO} disabled={!bg || !!busy} onClick={save}>{t(busy === "save" ? "Đang lưu…" : "Lưu mẫu")}</button>
          <button type="button" style={btnL} disabled={!!busy} onClick={preview}>{t(busy === "preview" ? "Đang tạo…" : "Xem trước PDF")}</button>
          <button type="button" style={btnL} onClick={() => setFields(DEFAULT)}>{t("Bố cục mặc định")}</button>
        </div>
        {loaded && <p style={sx("margin:8px 0 0;font-size:13px;color:#00695E;font-weight:600")}>{t("Đang mở mẫu đã lưu lúc {luc}.", { luc: stamp(loaded) })}</p>}
        {!saved && <p style={sx("margin:8px 0 0;font-size:13px;color:#56617A")}>{t("Xem trước PDF dùng mẫu đã lưu gần nhất trên máy chủ.")}</p>}
        {err && <div style={sx("margin-top:10px")}><Notice>{t(err)}</Notice></div>}
        {ok && <div style={sx("margin-top:10px")}><Notice tone="ok">{ok}</Notice></div>}
      </aside>

      <Batches dists={dists} />
    </div>
  );
}

type Batch = { status: "IN_PROGRESS" | "FAILED" | "COMPLETED" | "NOT_STARTED" | "PARTIAL" | "TEMPLATE_REQUIRED"; totalEligibleFinishers: number; generatedActiveCount: number; queuedCount: number; failedCount: number; failedResults: { lastError: string | null }[] };
const BATCH_LOOK: Record<Batch["status"], [string, string, string]> = {
  NOT_STARTED: ["CHƯA TẠO", "#EEF2F7", "#3A4663"], IN_PROGRESS: ["ĐANG TẠO", "#E2EAFB", "#123F8C"], COMPLETED: ["ĐÃ XONG", "#D6F5F0", "#00695E"],
  PARTIAL: ["CÒN THIẾU", "#FCEFC9", "#7A4E00"], FAILED: ["LỖI", "#FFE9E1", "#A8340A"], TEMPLATE_REQUIRED: ["CẦN MẪU", "#FCEFC9", "#7A4E00"],
};

function Batches({ dists }: { dists: Distance[] }) {
  const { t } = useT();
  const qc = useQueryClient();
  const qs = useQueries({
    queries: dists.map((d) => ({
      queryKey: ["cert-batch", d.maCuLy],
      refetchInterval: (q: { state: { data?: Batch } }) => (q.state.data?.status === "IN_PROGRESS" ? 3000 : false as const),
      queryFn: ({ signal }: { signal: AbortSignal }) => api<Batch>(`/organizer/distances/${d.maCuLy}/certificates/batch-status`, { signal }),
    })),
  });
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  async function run(d: Distance) {
    setBusy(d.maCuLy);
    setErr("");
    try {
      await api(`/organizer/distances/${d.maCuLy}/certificates/generate-batch`, { method: "POST" });
      qc.invalidateQueries({ queryKey: ["cert-batch", d.maCuLy] });
    } catch (e) {
      setErr(`${d.tenCuLy}: ${errorText(e)}`);
    } finally {
      setBusy("");
    }
  }
  return (
    <section aria-label={t("Tạo hàng loạt")} style={sx("background:#fff;border:1px solid #DCE3EC;padding:18px;min-width:0")}>
      <h2 style={H2}>{t("Tạo hàng loạt")}</h2>
      <p style={sx("margin:0 0 10px;font-size:14px;color:#3A4663")}>{t("Chỉ tạo cho VĐV về đích của cự ly đã chốt kết quả. VĐV tải được sau khi công bố. Khi kết quả được hiệu chỉnh, chứng nhận của người liên quan tự tạo lại.")}</p>
      {dists.map((d, i) => {
        const q = qs[i];
        const b = q.data;
        const lk = b ? BATCH_LOOK[b.status] : undefined;
        const blocked = !b || b.status === "IN_PROGRESS" || b.status === "COMPLETED" || b.totalEligibleFinishers === 0;
        return (
          <div key={d.maCuLy} style={sx("display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:space-between;padding:12px 0;border-top:1px solid #EEF2F7")}>
            <div>
              <div style={sx("display:flex;gap:8px;align-items:center")}><strong>{d.tenCuLy}</strong>{lk && <span style={tag(lk[1], lk[2])}>{t(lk[0])}</span>}</div>
              <div style={sx("font-size:13px;color:#56617A;margin-top:2px")}>
                {q.isError ? errorText(q.error) : b ? t("{a}/{b} VĐV đã có chứng nhận", { a: b.generatedActiveCount, b: b.totalEligibleFinishers }) + (b.queuedCount ? `, ${t("{n} đang chờ", { n: b.queuedCount })}` : "") + (b.failedCount ? `, ${t("{n} lỗi", { n: b.failedCount })}` : "") : t("Đang tải…")}
              </div>
              {b?.failedResults?.[0]?.lastError && <div style={sx("font-size:13px;color:#A8340A")}>{b.failedResults[0].lastError}</div>}
            </div>
            <button type="button" style={mx(btnN, blocked && "background:#EEF2F7;color:#56617A;cursor:not-allowed")} disabled={blocked || busy === d.maCuLy} onClick={() => run(d)}>
              {t(busy === d.maCuLy ? "Đang gửi…" : b?.status === "PARTIAL" || b?.status === "FAILED" ? "Tạo phần còn thiếu" : "Tạo chứng nhận")}
            </button>
          </div>
        );
      })}
      {err && <div style={sx("margin-top:10px")}><Notice>{t(err)}</Notice></div>}
    </section>
  );
}
