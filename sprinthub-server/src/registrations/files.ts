import { Worker } from 'node:worker_threads';
import {
  ForbiddenException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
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
let inFlight = 0;
type Parsed = {
  rows?: Record<string, string>[];
  forbidden?: boolean;
  error?: string;
};
export async function roster(file?: Upload, ownEmail?: string) {
  if (!file || extname(file.originalname).toLowerCase() !== '.xlsx')
    throw new BadRequestException('Cần tệp .xlsx.');
  if (file.buffer.length > 2 * 1024 * 1024)
    throw new PayloadTooLargeException('Tệp Excel vượt 2 MiB.');
  if (inFlight >= 2)
    throw new ServiceUnavailableException(
      'Đang xử lý danh sách khác. Vui lòng thử lại.',
    );
  const worker = new Worker(
    new URL(
      import.meta.url.endsWith('.ts')
        ? './roster-worker.ts'
        : './roster-worker.js',
      import.meta.url,
    ),
    {
      workerData: { input: Uint8Array.from(file.buffer), ownEmail },
      resourceLimits: {
        maxOldGenerationSizeMb: 128,
        maxYoungGenerationSizeMb: 24,
        stackSizeMb: 4,
      },
      env: {},
    },
  );
  inFlight++;
  try {
    const result = await new Promise<Parsed>((resolve, reject) => {
      const fail = () =>
        reject(
          new BadRequestException('Excel lỗi hoặc vượt giới hạn tài nguyên.'),
        );
      const timer = setTimeout(
        () =>
          reject(
            new BadRequestException(
              'Quá 8 giây đọc Excel. Hãy giảm dung lượng tệp.',
            ),
          ),
        8000,
      );
      worker.once('message', resolve);
      worker.once('error', fail);
      worker.once('exit', () => {
        clearTimeout(timer);
        fail();
      });
    });
    if (result.forbidden)
      throw new ForbiddenException(
        'Cần phân công đại diện nhóm của đúng giải.',
      );
    if (!result.rows)
      throw new BadRequestException(
        result.error ?? 'Dữ liệu Excel không hợp lệ.',
      );
    return result.rows.map((data, i) => {
      const row = plainToInstance(ExcelRow, data);
      if (validateSync(row).length)
        throw new BadRequestException(
          'Dữ liệu Excel không hợp lệ ở dòng ' + (i + 2),
        );
      return row;
    });
  } finally {
    try {
      await worker.terminate();
    } finally {
      inFlight--;
    }
  }
}
