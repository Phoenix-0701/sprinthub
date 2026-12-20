import { BadRequestException } from '@nestjs/common';
import { zipSync, strToU8, unzipSync, strFromU8 } from 'fflate';
import sharp from 'sharp';
import { extname } from 'node:path';
export const wordType =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const ns = 'http://schemas.openxmlformats.org';
/** Một đoạn chữ cùng kiểu; sz tính bằng pt. */
export type Run = {
  t: string;
  b?: boolean;
  i?: boolean;
  u?: boolean;
  sz?: number;
};
export type Para = {
  runs: string | Run[];
  align?: 'left' | 'center' | 'right' | 'both';
  /** Thụt dòng đầu 1 cm như văn bản hành chính. */
  indent?: boolean;
  before?: number;
  after?: number;
  /** Giữ đoạn này cùng trang với đoạn kế tiếp (tiêu đề mục). */
  keep?: boolean;
  pageBreak?: boolean;
};
export type Table = {
  rows: (string | Para | Para[])[][];
  /** Độ rộng cột theo twip (1 cm ≈ 567). */
  widths: number[];
  borders?: boolean;
  /** Dòng đầu in đậm, nền xám, lặp lại khi sang trang. */
  header?: boolean;
};
export type Block = string | Para | { table: Table };

const escape = (s: string) =>
  s
    // XML 1.0 excludes these control characters from text nodes.
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
function run(r: Run) {
  const props =
    (r.b ? '<w:b/>' : '') +
    (r.i ? '<w:i/>' : '') +
    (r.u ? '<w:u w:val="single"/>' : '') +
    (r.sz ? `<w:sz w:val="${r.sz * 2}"/><w:szCs w:val="${r.sz * 2}"/>` : '');
  return (
    '<w:r>' +
    (props ? `<w:rPr>${props}</w:rPr>` : '') +
    `<w:t xml:space="preserve">${escape(r.t)}</w:t></w:r>`
  );
}
function para(p: string | Para, bold = false): string {
  const x = typeof p === 'string' ? { runs: p } : p;
  const runs = typeof x.runs === 'string' ? [{ t: x.runs, b: bold }] : x.runs;
  return (
    '<w:p><w:pPr>' +
    (x.keep ? '<w:keepNext/>' : '') +
    (x.pageBreak ? '<w:pageBreakBefore/>' : '') +
    `<w:spacing w:before="${(x.before ?? 0) * 20}" w:after="${(x.after ?? 6) * 20}"/>` +
    (x.indent ? '<w:ind w:firstLine="567"/>' : '') +
    `<w:jc w:val="${x.align ?? 'both'}"/></w:pPr>` +
    runs.map((r) => run(bold ? { b: true, ...r } : r)).join('') +
    '</w:p>'
  );
}
function table(t: Table) {
  const line = t.borders
    ? '<w:top w:val="single" w:sz="4" w:color="000000"/><w:left w:val="single" w:sz="4" w:color="000000"/><w:bottom w:val="single" w:sz="4" w:color="000000"/><w:right w:val="single" w:sz="4" w:color="000000"/><w:insideH w:val="single" w:sz="4" w:color="000000"/><w:insideV w:val="single" w:sz="4" w:color="000000"/>'
    : '<w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/>';
  const rows = t.rows.map((row, ri) => {
    const head = !!t.header && ri === 0;
    return (
      '<w:tr>' +
      (head ? '<w:trPr><w:tblHeader/></w:trPr>' : '') +
      row
        .map((cell, ci) => {
          const ps = Array.isArray(cell) ? cell : [cell];
          return (
            `<w:tc><w:tcPr><w:tcW w:w="${t.widths[ci]}" w:type="dxa"/>` +
            (head
              ? '<w:shd w:val="clear" w:color="auto" w:fill="E7E6E6"/>'
              : '') +
            `<w:vAlign w:val="${t.borders ? 'center' : 'top'}"/></w:tcPr>` +
            ps
              .map((p) =>
                para(
                  typeof p === 'string'
                    ? {
                        runs: p,
                        align: t.borders ? 'left' : 'center',
                        after: 0,
                      }
                    : p,
                  head,
                ),
              )
              .join('') +
            '</w:tc>'
          );
        })
        .join('') +
      '</w:tr>'
    );
  });
  return (
    '<w:tbl><w:tblPr>' +
    `<w:tblW w:w="${t.widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/>` +
    '<w:jc w:val="center"/>' +
    `<w:tblBorders>${line}</w:tblBorders>` +
    '<w:tblLayout w:type="fixed"/>' +
    '<w:tblCellMar><w:left w:w="85" w:type="dxa"/><w:right w:w="85" w:type="dxa"/></w:tblCellMar>' +
    '</w:tblPr><w:tblGrid>' +
    t.widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('') +
    '</w:tblGrid>' +
    rows.join('') +
    // Word bắt buộc có đoạn sau bảng; để đoạn rỗng nhỏ.
    '</w:tbl><w:p><w:pPr><w:spacing w:after="0"/></w:pPr></w:p>'
  );
}
/** Khổ A4, lề theo Nghị định 30/2020/NĐ-CP: trên 2 cm, dưới 2 cm, trái 3 cm, phải 1,5 cm. */
export const pageText = 11906 - 1701 - 851;
export function makeWord(blocks: Block[]) {
  const body = blocks
    .map((b) =>
      typeof b === 'object' && 'table' in b ? table(b.table) : para(b),
    )
    .join('');
  const font =
    '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/>';
  return Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8(
        `<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
      ),
      '_rels/.rels': strToU8(
        `<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
      ),
      'word/_rels/document.xml.rels': strToU8(
        `<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
      ),
      'word/styles.xml': strToU8(
        `<w:styles xmlns:w="${ns}/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr>${font}<w:sz w:val="26"/><w:szCs w:val="26"/><w:lang w:val="vi-VN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblCellMar><w:left w:w="85" w:type="dxa"/><w:right w:w="85" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`,
      ),
      'word/document.xml': strToU8(
        `<w:document xmlns:w="${ns}/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="851" w:bottom="1134" w:left="1701" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`,
      ),
    }),
  );
}
export type Upload = { originalname: string; buffer: Buffer; mimetype: string };
/** Ảnh QR thanh toán: chỉ PNG, JPEG, WEBP giải mã được, tối đa 1 MiB và 12 triệu điểm ảnh. */
export async function qrImage(file?: Upload) {
  const b = file?.buffer;
  if (!b?.length) throw new BadRequestException('Thiếu anhQR.');
  if (b.length > 1024 * 1024)
    throw new BadRequestException('Ảnh QR tối đa 1 MB.');
  const type =
    b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
      ? 'image/png'
      : b.subarray(0, 3).toString('hex') === 'ffd8ff'
        ? 'image/jpeg'
        : b.subarray(0, 4).toString() === 'RIFF' &&
            b.subarray(8, 12).toString() === 'WEBP'
          ? 'image/webp'
          : null;
  if (!type)
    throw new BadRequestException('Ảnh QR phải là PNG, JPG hoặc WEBP.');
  try {
    const decoder = sharp(b, { limitInputPixels: 12_000_000, failOn: 'warning' });
    const meta = await decoder.metadata();
    if ('image/' + meta.format !== type || (meta.pages ?? 1) > 1)
      throw new Error('Unsupported format');
    // Đọc hết dữ liệu ảnh, không chỉ phần đầu tệp. Không xác minh chủ tài khoản.
    await decoder.raw().toBuffer();
  } catch {
    throw new BadRequestException(
      'Không đọc được ảnh QR. Chọn ảnh tĩnh hợp lệ, tối đa 12 triệu điểm ảnh.',
    );
  }
  return `data:${type};base64,${b.toString('base64')}`;
}
export function proofType(file?: Upload) {
  const b = file?.buffer;
  if (!b?.length || !file) throw new BadRequestException('Thiếu fileDauMoc.');
  const ext = extname(file.originalname).toLowerCase();
  if (
    ext === '.pdf' &&
    b.subarray(0, 5).toString() === '%PDF-' &&
    b.subarray(-1024).includes(Buffer.from('%%EOF'))
  )
    return 'application/pdf';
  if (
    ext === '.png' &&
    b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
    b.subarray(-8, -4).toString() === 'IEND'
  )
    return 'image/png';
  if (
    (ext === '.jpg' || ext === '.jpeg') &&
    b.subarray(0, 3).toString('hex') === 'ffd8ff' &&
    b.subarray(-2).toString('hex') === 'ffd9'
  )
    return 'image/jpeg';
  if (ext === '.docx' && b.length >= 4 && b.readUInt32LE(0) === 0x04034b50) {
    try {
      const parts = unzipSync(b, {
        filter: (f) =>
          ['[Content_Types].xml', 'word/document.xml'].includes(f.name) &&
          f.originalSize <= 4 * 1024 * 1024,
      });
      if (
        parts['word/document.xml'] &&
        strFromU8(parts['[Content_Types].xml']).includes(
          'wordprocessingml.document.main+xml',
        )
      )
        return wordType;
    } catch {
      /* Invalid package. */
    }
  }
  throw new BadRequestException(
    'Nội dung và đuôi tệp phải tương ứng với Word, PDF, JPG hoặc PNG.',
  );
}
