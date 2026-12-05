import { BadRequestException } from '@nestjs/common';
import { zipSync, strToU8, unzipSync, strFromU8 } from 'fflate';
import { extname } from 'node:path';
export const wordType =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const ns = 'http://schemas.openxmlformats.org';
export function makeWord(lines: string[]) {
  const escape = (s: string) =>
    s
      // XML 1.0 excludes these control characters from text nodes.
      // oxlint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
  const paragraphs = lines
    .map(
      (line) =>
        '<w:p><w:r><w:t xml:space="preserve">' +
        escape(line) +
        '</w:t></w:r></w:p>',
    )
    .join('');
  return Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8(
        `<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
      ),
      '_rels/.rels': strToU8(
        `<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
      ),
      'word/document.xml': strToU8(
        `<w:document xmlns:w="${ns}/wordprocessingml/2006/main"><w:body>${paragraphs}<w:sectPr/></w:body></w:document>`,
      ),
    }),
  );
}
export type Upload = { originalname: string; buffer: Buffer; mimetype: string };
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
