/** Sự kiện lịch (RFC 5545) để thêm ngày chạy vào Google Calendar, Apple Calendar hoặc Outlook. */
export type CalendarEvent = { id: string; title: string; start: string; end: string; place: string; note: string; url: string; now?: number };

const utc = (iso: string | number) => new Date(iso).toISOString().replace(/[-:]|\.\d{3}/g, "");
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");

/** Mỗi dòng tối đa 75 byte; phần sau xuống dòng và thụt một dấu cách. Không cắt giữa một chữ có dấu. */
function fold(line: string) {
  const size = (s: string) => new TextEncoder().encode(s).length;
  let out = "", used = 0;
  for (const ch of line) {
    const n = size(ch);
    if (used + n > 75) {
      out += "\r\n ";
      used = 1;
    }
    out += ch;
    used += n;
  }
  return out;
}

export function icsFile(e: CalendarEvent) {
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//SprintHub//VI", "BEGIN:VEVENT",
    `UID:${e.id}@sprinthub`, `DTSTAMP:${utc(e.now ?? Date.now())}`, `DTSTART:${utc(e.start)}`, `DTEND:${utc(e.end)}`,
    `SUMMARY:${esc(e.title)}`, `LOCATION:${esc(e.place)}`, `DESCRIPTION:${esc(e.note)}`, `URL:${e.url}`,
    "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(e.title)}`, "TRIGGER:-P1D", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ].map(fold).join("\r\n") + "\r\n";
}
