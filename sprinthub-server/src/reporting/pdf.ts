import PDFDocument from 'pdfkit';
import { existsSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { BadRequestException } from '@nestjs/common';
import type { Upload } from '../registrations/files.js';
import { receipt } from '../registrations/files.js';
export function writePdf(
  font: string | undefined,
  draw: (pdf: PDFKit.PDFDocument) => void,
  landscape = false,
) {
  return new Promise<Buffer>((resolve, reject) => {
    const path = [
      font,
      'C:/Windows/Fonts/arial.ttf',
      '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
      '/System/Library/Fonts/Supplemental/Arial.ttf',
    ].find((p): p is string => !!p && existsSync(p));
    if (!path) throw Error('CERT_FONT_REQUIRED');
    const pdf = new PDFDocument({
        size: 'A4',
        layout: landscape ? 'landscape' : 'portrait',
        margin: landscape ? 0 : 48,
      }),
      chunks: Buffer[] = [];
    pdf.on('data', (b: Buffer) => chunks.push(b));
    pdf.once('error', reject);
    pdf.once('end', () => resolve(Buffer.concat(chunks)));
    try {
      pdf.font(path);
      draw(pdf);
      pdf.end();
    } catch (e) {
      pdf.destroy();
      reject(e);
    }
  });
}
const required = [
  'fullName',
  'bib',
  'raceName',
  'eventDate',
  'distance',
  'gunTime',
  'chipTime',
  'pace',
  'version',
] as const;
const fields = [...required, 'genderRank', 'ageGroupRank'] as const;
export type Values = Record<(typeof fields)[number], string>;
type Placement = { key: keyof Values; x: number; y: number; fontSize: number };
export type Layout = { fields: Placement[] };
function invalid(): never {
  throw new BadRequestException(
    'Bố cục phải có đủ trường bắt buộc, mỗi trường một lần và nằm trong trang A4 ngang.',
  );
}
const bounded = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
export function layout(input: unknown): Layout {
  if (
    !input ||
    typeof input !== 'object' ||
    !('fields' in input) ||
    !Array.isArray(input.fields) ||
    input.fields.length > fields.length
  )
    return invalid();
  const used = new Set<string>();
  const placements = input.fields.map((p: Placement) => {
    if (
      !p ||
      !fields.includes(p.key) ||
      used.has(p.key) ||
      !bounded(p.x, 0, 800) ||
      !bounded(p.y, 0, 545) ||
      !bounded(p.fontSize ?? 16, 8, 36)
    )
      return invalid();
    used.add(p.key);
    return { key: p.key, x: p.x, y: p.y, fontSize: p.fontSize ?? 16 };
  });
  if (required.some((k) => !used.has(k))) return invalid();
  return { fields: placements };
}
export const example: Values = {
  fullName: 'Nguyễn Minh An',
  bib: '105',
  raceName: 'Sprinthub Run',
  eventDate: '01/12/2026',
  distance: '10 km',
  gunTime: '00:51:05',
  chipTime: '00:50:12',
  pace: '5:01 /km',
  genderRank: '2',
  ageGroupRank: '1',
  version: 'v1',
};
const labels: Values = {
  fullName: '',
  raceName: '',
  bib: 'BIB ',
  eventDate: 'Ngày ',
  distance: 'Cự ly ',
  gunTime: 'Gun Time ',
  chipTime: 'Chip Time ',
  pace: 'Pace ',
  genderRank: 'Hạng giới tính ',
  ageGroupRank: 'Hạng nhóm tuổi ',
  version: 'Phiên bản ',
};
export function background(file?: Upload) {
  if (!file) throw new BadRequestException('Thiếu ảnh nền.');
  try {
    const type = receipt(file),
      b = file.buffer;
    if (type === 'image/png') {
      const width = b.readUInt32BE(16),
        height = b.readUInt32BE(20);
      if (!width || !height || width * height > 8000000) throw Error();
      const parts: Buffer[] = [];
      let pos = 8;
      while (pos + 12 <= b.length) {
        const n = b.readUInt32BE(pos);
        if (n > b.length - pos - 12) throw Error();
        if (b.toString('ascii', pos + 4, pos + 8) === 'IDAT')
          parts.push(b.subarray(pos + 8, pos + 8 + n));
        pos += 12 + n;
      }
      if (
        pos !== b.length ||
        !parts.length ||
        !inflateSync(Buffer.concat(parts), {
          maxOutputLength: 32 * 1024 * 1024,
        }).length
      )
        throw Error();
    } else if (type !== 'image/jpeg') throw Error();
    return b;
  } catch {
    throw new BadRequestException(
      'Ảnh nền PNG/JPEG không hợp lệ hoặc vượt giới hạn.',
    );
  }
}
export function certificatePdf(
  font: string | undefined,
  values: Values,
  template?: { layout: unknown; background: Uint8Array } | null,
) {
  return writePdf(
    font,
    (pdf) => {
      if (template) {
        pdf.image(Buffer.from(template.background), 0, 0, {
          width: pdf.page.width,
          height: pdf.page.height,
        });
        for (const p of layout(template.layout).fields)
          pdf
            .fontSize(p.fontSize)
            .text(labels[p.key] + values[p.key], p.x, p.y, {
              width: pdf.page.width - p.x - 8,
              height: pdf.page.height - p.y - 4,
              ellipsis: true,
            });
      } else {
        pdf
          .fontSize(26)
          .text('CHỨNG NHẬN HOÀN THÀNH', 0, 50, { align: 'center' });
        for (const k of fields)
          pdf
            .moveDown(0.4)
            .fontSize(16)
            .text(labels[k] + values[k], { align: 'center' });
      }
    },
    true,
  );
}
export function elapsed(seconds: number | null) {
  if (seconds === null) return '—';
  return [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
    .map((x) => String(x).padStart(2, '0'))
    .join(':');
}
export function pace(seconds: number | null, km: number) {
  if (seconds === null || km <= 0) return '—';
  const p = Math.round(seconds / km);
  return Math.floor(p / 60) + ':' + String(p % 60).padStart(2, '0') + ' /km';
}
