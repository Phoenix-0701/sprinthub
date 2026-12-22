"use client";

import type { LayerGroup, Map as LeafletMap } from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { fmtKm, fmtNumber } from "@/lib/format";
import { elevation, gpxFromDataUrl, gpxSource, gpxTrack, pointAt, trackUntil, type Track } from "@/lib/gpx";
import { useT } from "@/lib/i18n";
import { sx } from "@/lib/sx";

export type MapStop = { id: string; name: string; km: number; type: string; passed?: boolean };

/**
 * Bản đồ tuyến thật từ tệp GPX và mặt cắt độ cao (nếu tệp có độ cao).
 * `free`: giải chạy tự do, tệp chỉ có điểm xuất phát và về đích nên không vẽ đường nối.
 * `runner`: vị trí gần nhất đã biết của một VĐV; phần tuyến đã chạy được tô cam.
 * Ảnh nền của OpenStreetMap, dùng theo https://operations.osmfoundation.org/policies/tiles/:
 * chỉ tải ô đang xem, luôn hiện ghi công. Trang có rất đông người xem thì nên đổi sang nhà cung cấp có hợp đồng.
 */
export default function RouteMap({ gpx, km, stops: given, runner, free }: { gpx: string | null | undefined; km: number; stops: MapStop[]; free?: boolean; runner?: { km: number; label: string } }) {
  const text = useMemo(() => gpxFromDataUrl(gpx), [gpx]);
  const track = useMemo(() => gpxTrack(text), [text]);
  // Trang cha tạo mảng mới mỗi lần vẽ; so theo nội dung để bản đồ không bị dựng lại.
  const key = JSON.stringify(given);
  const stops = useMemo(() => JSON.parse(key) as MapStop[], [key]);
  const source = gpxSource(text);
  const { t } = useT();
  const [at, setAt] = useState<number | null>(null);
  if (track.pts.length < 2) return null;
  return (
    <div className="fade-up">
      <MapView track={track} km={km} stops={stops} runner={runner} at={at} free={free} />
      {!free && <Elevation track={track} km={km} stops={stops} at={at} onAt={setAt} />}
      {source && <p style={sx("margin:4px 0 0;font-size:12px;color:#56617A")}>{t("Nguồn dữ liệu tuyến:")} {source}</p>}
    </div>
  );
}

/** Xuất phát và về đích thường cùng một chỗ: gộp các trạm cách nhau dưới 60 m thành một biển. */
function groupStops(track: Track, km: number, stops: MapStop[]) {
  const out: { lat: number; lon: number; list: MapStop[] }[] = [];
  for (const s of [...stops].sort((a, b) => a.km - b.km)) {
    const p = pointAt(track, s.km, km);
    if (!p) continue;
    const near = out.find((g) => Math.hypot((g.lat - p.lat) * 111_320, (g.lon - p.lon) * 111_320 * Math.cos((p.lat * Math.PI) / 180)) < 60);
    if (near) near.list.push(s);
    else out.push({ lat: p.lat, lon: p.lon, list: [s] });
  }
  return out;
}

function MapView({ track, km, stops, runner, at, free }: { track: Track; km: number; stops: MapStop[]; free?: boolean; runner?: { km: number; label: string }; at: number | null }) {
  const { t } = useT();
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<{ L: typeof import("leaflet"); m: LeafletMap } | null>(null);
  const [failed, setFailed] = useState(false);
  const cursor = useRef<LayerGroup | null>(null);

  // Chỉ dựng bản đồ khi người xem cuộn tới gần.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let gone = false;
    let made: LeafletMap | undefined;
    const io = new IntersectionObserver(async ([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      try {
        const L = (await import("leaflet")).default;
        if (gone) return;
        // Điện thoại: kéo bằng hai ngón để không giành thao tác cuộn trang. Máy tính: bấm vào bản đồ rồi mới phóng bằng con lăn.
        made = L.map(el, { scrollWheelZoom: false, dragging: !L.Browser.mobile, zoomSnap: 0.5 });
        const m = made;
        m.attributionControl.setPrefix(false);
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
        }).addTo(m);
        m.on("click", () => m.scrollWheelZoom.enable());
        m.on("mouseout", () => m.scrollWheelZoom.disable());
        m.fitBounds(L.latLngBounds(track.pts.map((p) => [p.lat, p.lon])), { padding: [44, 44], maxZoom: 16 });
        setMap({ L, m });
      } catch {
        setFailed(true);
      }
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => {
      gone = true;
      io.disconnect();
      made?.remove();
      setMap(null);
    };
  }, [track]);

  const runnerKm = runner?.km;
  const runnerLabel = runner?.label;
  useEffect(() => {
    if (!map) return;
    const { L, m } = map;
    const g = L.layerGroup().addTo(m);
    const line = track.pts.map((p) => [p.lat, p.lon] as [number, number]);
    const has = runnerKm !== undefined;
    if (!free) {
      L.polyline(line, { color: "#0F1A36", weight: 9, interactive: false }).addTo(g);
      L.polyline(line, { color: has ? "#FFFFFF" : "#FF5A1F", weight: 5, interactive: false }).addTo(g);
    }
    if (has && !free) L.polyline(trackUntil(track, runnerKm, km).map((p) => [p.lat, p.lon] as [number, number]), { color: "#FF5A1F", weight: 5, interactive: false }).addTo(g);
    for (const s of groupStops(track, km, stops)) {
      // VĐV đang ở đúng trạm này thì biển BIB thay cho biển trạm.
      if (has && s.list.some((x) => x.km === runnerKm)) continue;
      const end = s.list.some((x) => x.type === "START" || x.type === "FINISH");
      const label = document.createElement("span");
      label.className = `map-stop${end ? " end" : ""}`;
      label.textContent = s.list.map((x) => (x.type === "START" ? "Start" : x.type === "FINISH" ? "Finish" : fmtNumber(x.km.toFixed(1)))).join(" / ");
      const tip = document.createElement("span");
      tip.textContent = s.list.map((x) => `${x.name}, ${fmtKm(x.km)}`).join(" · ");
      L.marker([s.lat, s.lon], { icon: L.divIcon({ className: "", html: label, iconSize: [0, 0] }), alt: tip.textContent, title: tip.textContent, zIndexOffset: end ? 200 : 0 })
        .bindTooltip(tip, { direction: "top", offset: [0, -30] })
        .addTo(g);
    }
    const p = has ? pointAt(track, runnerKm, km) : null;
    if (p) {
      const pin = document.createElement("span");
      pin.className = "map-runner";
      pin.textContent = runnerLabel ?? "";
      L.marker([p.lat, p.lon], { icon: L.divIcon({ className: "", html: pin, iconSize: [0, 0] }), alt: runnerLabel, zIndexOffset: 500 }).addTo(g);
    }
    return () => {
      g.remove();
    };
  }, [map, track, km, stops, runnerKm, runnerLabel, free]);

  // Điểm đang rê trên biểu đồ độ cao.
  useEffect(() => {
    if (!map) return;
    cursor.current?.remove();
    const p = at === null ? null : pointAt(track, at, km);
    if (p) cursor.current = map.L.layerGroup([map.L.circleMarker([p.lat, p.lon], { radius: 8, color: "#fff", weight: 3, fillColor: "#0F1A36", fillOpacity: 1, interactive: false })]).addTo(map.m);
  }, [map, at, track, km]);

  if (failed) return null;
  return <div ref={box} role="region" aria-label={t("Bản đồ tuyến đường")} className="route-map" />;
}

const W = 1000, H = 150, TOP = 14;

function Elevation({ track, km, stops, at, onAt }: { track: Track; km: number; stops: MapStop[]; at: number | null; onAt: (km: number | null) => void }) {
  const { t } = useT();
  const id = useId();
  const e = useMemo(() => elevation(track, km), [track, km]);
  if (!e) return null;
  // Trục dọc luôn trải ít nhất 40 m để tuyến phẳng không bị vẽ thành núi.
  const mid = (e.min + e.max) / 2;
  const half = Math.max((e.max - e.min) / 2, 20);
  const hi = Math.ceil((mid + half) / 10) * 10;
  const lo = Math.min(mid - half, hi - 40);
  const x = (k: number) => (k / km) * W;
  const y = (m: number) => TOP + (1 - (m - lo) / (hi - lo)) * (H - TOP);
  const path = e.pts.map((p, i) => `${i ? "L" : "M"}${x(p.km).toFixed(1)} ${y(p.ele).toFixed(1)}`).join("");
  const hit = at === null ? null : e.pts[Math.round((at / km) * (e.pts.length - 1))];
  const move = (ev: React.PointerEvent<HTMLDivElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    onAt(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) * km);
  };
  const m = (v: number) => `${fmtNumber(Math.round(v))} m`;
  const step = [1, 2, 5, 10].find((s) => km / s <= 8) ?? 20;
  const ticks = Array.from({ length: Math.floor(km / step) + 1 }, (_, i) => i * step);
  return (
    <figure style={sx("margin:20px 0 0")} aria-labelledby={id}>
      <figcaption id={id} style={sx("display:flex;flex-wrap:wrap;gap:4px 20px;align-items:baseline;margin-bottom:6px")}>
        <strong>{t("Mặt cắt độ cao")}</strong>
        <span style={sx("font-size:14px;color:#3A4663")}>{t("Tổng leo {gain} m, thấp nhất {min} m, cao nhất {max} m", { gain: fmtNumber(e.gain), min: fmtNumber(Math.round(e.min)), max: fmtNumber(Math.round(e.max)) })}</span>
        <span aria-hidden="true" style={sx("margin-left:auto;font-weight:700;min-height:22px")}>{hit ? `${fmtKm(Number(hit.km.toFixed(1)))}, ${m(hit.ele)}` : ""}</span>
      </figcaption>
      <div className="elev" onPointerMove={move} onPointerDown={move} onPointerLeave={() => onAt(null)}>
        <svg aria-hidden="true" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          {[lo + (hi - lo) / 2, hi].map((v) => <line key={v} x1="0" x2={W} y1={y(v)} y2={y(v)} stroke="#E2E8F0" vectorEffect="non-scaling-stroke" />)}
          <path d={`${path}L${W} ${H}L0 ${H}Z`} fill="#00A896" opacity=".22" />
          <path d={path} fill="none" stroke="#008F80" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          {stops.filter((s) => s.type === "CHECKPOINT").map((s) => <line key={s.id} x1={x(s.km)} x2={x(s.km)} y1={TOP} y2={H} stroke="#8391A8" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />)}
          <line x1="0" x2={W} y1={H} y2={H} stroke="#0F1A36" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
        {hit && (
          <>
            <span aria-hidden="true" style={{ position: "absolute", top: 0, bottom: 0, left: `${(hit.km / km) * 100}%`, width: 1, background: "#0F1A36" }} />
            <span aria-hidden="true" style={{ position: "absolute", left: `${(hit.km / km) * 100}%`, top: `${(y(hit.ele) / H) * 100}%`, width: 12, height: 12, margin: "-6px 0 0 -6px", borderRadius: "50%", background: "#0F1A36", border: "2px solid #fff" }} />
          </>
        )}
        <span aria-hidden="true" style={sx("position:absolute;left:0;top:0;font-size:12px;color:#56617A")}>{m(hi)}</span>
      </div>
      <div aria-hidden="true" style={sx("position:relative;height:20px;font-size:12px;color:#56617A")}>
        {ticks.map((k) => <span key={k} style={{ position: "absolute", left: `${(k / km) * 100}%`, top: 3, transform: `translateX(${k === 0 ? "0" : k / km > 0.96 ? "-100%" : "-50%"})` }}>{k === 0 ? "0 km" : k}</span>)}
      </div>
    </figure>
  );
}
