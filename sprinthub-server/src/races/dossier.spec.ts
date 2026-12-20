import { Prisma } from '@prisma/client';
import { strFromU8, unzipSync } from 'fflate';
import { writeFileSync } from 'node:fs';
import { dossierDocument } from './dossier-template.js';
import sharp from 'sharp';
import { makeWord, proofType, qrImage, wordType } from './dossier.js';

const d = (v: number) => new Prisma.Decimal(v);
const race = {
  name: 'Phố Biển <Xuân> 2027',
  description: 'Giải chạy cộng đồng & gây quỹ',
  organizationUnit: 'CLB Chạy bộ Đà Nẵng',
  location: 'Công viên Biển Đông, Đà Nẵng',
  contactInfo: 'btc@example.org',
  eventDate: new Date('2027-01-30T23:00:00Z'),
  registrationOpensAt: new Date('2026-12-01T01:00:00Z'),
  registrationDeadline: new Date('2027-01-20T16:59:00Z'),
  rulesVersion: '1.0',
  rulesUrl: 'https://example.org/dieu-le.pdf',
  expectedParticipants: 1500,
  complaintWindowHours: 48,
  distances: [
    {
      name: '10K',
      distanceKm: d(10),
      entryFee: d(350000),
      capacity: 800,
      minAge: 16,
      gpxFileUrl: 'data:application/gpx+xml;base64,AAAA',
      ageGroups: [
        { label: 'Nam 18-39', minAge: 18, maxAge: 39, genderCategory: 'MALE' },
      ],
      startWaves: [
        { name: 'A', scheduledStartTime: new Date('2027-01-30T23:00:00Z') },
      ],
      checkpoints: [
        {
          sequenceOrder: 1,
          name: null,
          checkpointType: 'START',
          cumulativeDistanceKm: d(0),
          cutoffDurationSeconds: null,
        },
        {
          sequenceOrder: 2,
          name: 'Về đích',
          checkpointType: 'FINISH',
          cumulativeDistanceKm: d(10),
          cutoffDurationSeconds: 7200,
        },
      ],
    },
  ],
} as unknown as Parameters<typeof dossierDocument>[0];

describe('hồ sơ Word', () => {
  it('trình bày đơn theo thể thức hành chính, khổ A4, Times New Roman, escape ký tự XML', () => {
    const file = makeWord(dossierDocument(race, 'Nguyễn Văn An'));
    if (process.env.DOSSIER_SAMPLE)
      writeFileSync(process.env.DOSSIER_SAMPLE, file);
    const parts = unzipSync(file);
    const doc = strFromU8(parts['word/document.xml']);
    const text = doc.replace(/<[^>]+>/g, '');
    for (const s of [
      'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',
      'Độc lập - Tự do - Hạnh phúc',
      'ĐƠN ĐỀ NGHỊ',
      'Kính gửi: ',
      'CAM KẾT CỦA ĐƠN VỊ TỔ CHỨC',
      'ĐẠI DIỆN ĐƠN VỊ TỔ CHỨC',
      '350.000 đồng',
      '06:00 31/01/2027 (giờ Việt Nam)',
      '120 phút từ giờ xuất phát',
    ])
      expect(text).toContain(s);
    expect(doc).toContain('Phố Biển &lt;Xuân&gt; 2027');
    expect(doc).toContain('w:w="11906" w:h="16838"');
    expect(strFromU8(parts['word/styles.xml'])).toContain('Times New Roman');
    // Tệp sinh ra phải vượt qua chính bộ kiểm tra tệp Word khi BTC nộp lại.
    expect(
      proofType({
        originalname: 'ho-so.docx',
        buffer: file,
        mimetype: wordType,
      }),
    ).toBe(wordType);
  });
});

describe('ảnh QR thanh toán', () => {
  const up = (buffer: Buffer) => ({
    originalname: 'qr',
    mimetype: 'x',
    buffer,
  });
  it.each(['png', 'jpeg', 'webp'] as const)(
    'giải mã ảnh %s đầy đủ',
    async (format) => {
      const image = await sharp({
        create: { width: 96, height: 96, channels: 3, background: 'white' },
      })
        .toFormat(format)
        .toBuffer();
      await expect(qrImage(up(image))).resolves.toBe(
        'data:image/' + format + ';base64,' + image.toString('base64'),
      );
      await expect(
        qrImage(up(image.subarray(0, Math.floor(image.length / 2)))),
      ).rejects.toThrow();
    },
  );

  it('từ chối ảnh hỏng, sai loại, tệp quá 1 MiB hoặc thiếu ảnh', async () => {
    for (const b of [
      Buffer.from('89504e470d0a1a0a0000', 'hex'),
      Buffer.from('ffd8ffe000', 'hex'),
      Buffer.from('RIFF0000WEBPVP8 '),
    ])
      await expect(qrImage(up(b))).rejects.toThrow('Không đọc được');
    await expect(qrImage(up(Buffer.from('<svg/>')))).rejects.toThrow(
      'PNG, JPG hoặc WEBP',
    );
    await expect(
      qrImage(up(Buffer.alloc(1024 * 1024 + 1, 0xff))),
    ).rejects.toThrow('1 MB');
    await expect(qrImage()).rejects.toThrow('Thiếu anhQR');
  });
});
