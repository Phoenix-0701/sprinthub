import Excel from 'exceljs';
import { unzipSync } from 'fflate';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { BadRequestException } from '@nestjs/common';
import { extname } from 'node:path';
import { ExcelRow } from './registration.dto.js';
export type Upload = { buffer: Buffer; originalname: string };
export function receipt(f?: Upload) {
  const b = f?.buffer;
  if (!b || !f) throw new BadRequestException('Thiếu fileAnhBienLai.');
  const ext = extname(f.originalname).toLowerCase();
  if (
    ext === '.png' &&
    b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
    b.subarray(12, 16).toString() === 'IHDR' &&
    b.subarray(-8, -4).toString() === 'IEND'
  )
    return 'image/png';
  if (
    ['.jpg', '.jpeg'].includes(ext) &&
    b.subarray(0, 3).toString('hex') === 'ffd8ff' &&
    b.subarray(-2).toString('hex') === 'ffd9'
  )
    return 'image/jpeg';
  if (
    ext === '.webp' &&
    b.length >= 20 &&
    b.subarray(0, 4).toString() === 'RIFF' &&
    b.readUInt32LE(4) === b.length - 8 &&
    b.subarray(8, 12).toString() === 'WEBP' &&
    ['VP8 ', 'VP8L', 'VP8X'].includes(b.subarray(12, 16).toString())
  )
    return 'image/webp';
  throw new BadRequestException(
    'Biên lai phải là ảnh JPEG, PNG hoặc WebP đúng định dạng.',
  );
}
export async function roster(file?: Upload) {
  if (!file || extname(file.originalname).toLowerCase() !== '.xlsx')
    throw new BadRequestException('Cần tệp .xlsx.');
  const wb = new Excel.Workbook();
  try {
    let expanded = 0,
      entries = 0;
    unzipSync(file.buffer, {
      filter: (f) => {
        expanded += f.originalSize;
        if (++entries > 500 || expanded > 12 * 1024 * 1024) throw Error();
        return false;
      },
    });
    await wb.xlsx.load(Uint8Array.from(file.buffer).buffer);
  } catch {
    throw new BadRequestException('Excel hỏng hoặc vượt giới hạn giải nén.');
  }
  const sheet = wb.worksheets[0],
    allowed = [
      'email',
      'coAo',
      'nhomThiDau',
      'tenGiamHo',
      'sdtGiamHo',
      'quanHeGiamHo',
    ];
  if (
    !sheet ||
    wb.worksheets.length !== 1 ||
    sheet.rowCount < 2 ||
    sheet.rowCount > 51 ||
    sheet.columnCount > allowed.length
  )
    throw new BadRequestException('Cần một sheet và 1–50 dòng VĐV.');
  const keys = Array.from({ length: sheet.columnCount }, (_, i) =>
    sheet
      .getRow(1)
      .getCell(i + 1)
      .text.trim(),
  );
  if (
    !keys.includes('email') ||
    !keys.includes('coAo') ||
    keys.some((k) => !allowed.includes(k)) ||
    new Set(keys).size !== keys.length
  )
    throw new BadRequestException('Sai tiêu đề cột Excel.');
  const rows: ExcelRow[] = [];
  for (let n = 2; n <= sheet.rowCount; n++) {
    const data: Record<string, string> = {};
    keys.forEach((k, i) => {
      const v = sheet.getRow(n).getCell(i + 1).value;
      if (v === null || v === undefined || v === '') return;
      if (typeof v !== 'string')
        throw new BadRequestException(
          'Dòng ' + n + ': dùng ô văn bản cho ' + k,
        );
      data[k] = v.trim();
    });
    if (!Object.keys(data).length) continue;
    data.email = data.email?.toLowerCase();
    const row = plainToInstance(ExcelRow, data);
    if (validateSync(row).length)
      throw new BadRequestException('Dữ liệu Excel không hợp lệ ở dòng ' + n);
    rows.push(row);
  }
  if (!rows.length || new Set(rows.map((r) => r.email)).size !== rows.length)
    throw new BadRequestException('Danh sách rỗng hoặc email bị trùng.');
  return rows;
}
