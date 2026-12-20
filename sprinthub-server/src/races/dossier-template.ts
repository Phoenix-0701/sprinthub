import type { Prisma } from '@prisma/client';
import { cutoffMinutes } from '../configuration/checkpoint.js';
import { pageText, type Block, type Para } from './dossier.js';

type Race = Prisma.RaceGetPayload<{
  include: {
    distances: {
      include: { ageGroups: true; checkpoints: true; startWaves: true };
    };
  };
}>;

const vnTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour12: false,
});
const when = (d: Date | null | undefined) =>
  d ? vnTime.format(d) + ' (giờ Việt Nam)' : 'Chưa ấn định';
const money = (v: Prisma.Decimal | number) =>
  Number(v).toLocaleString('vi-VN') + ' đồng';
const km = (v: Prisma.Decimal | number) =>
  Number(v).toLocaleString('vi-VN', { maximumFractionDigits: 3 });
const gender = { MALE: 'Nam', FEMALE: 'Nữ', OTHER: 'Khác' } as const;

const heading = (t: string): Para => ({
  runs: [{ t, b: true }],
  before: 6,
  keep: true,
});
const item = (label: string, value: string): Para => ({
  runs: [{ t: '- ' + label + ': ' }, { t: value }],
  indent: true,
  after: 3,
});

/**
 * Đơn đề nghị cấp phép tổ chức giải chạy, trình bày theo thể thức văn bản hành chính
 * (Nghị định 30/2020/NĐ-CP): quốc hiệu, tiêu ngữ, kính gửi, căn cứ, nội dung, cam kết, ký tên.
 * Pháp luật không ban hành mẫu đơn cố định cho giải chạy; BTC sửa chỗ "……" trước khi trình ký.
 */
export function dossierDocument(r: Race, representative: string): Block[] {
  const unit = r.organizationUnit ?? '……………';
  const half = Math.round(pageText * 0.42);
  const top: Block = {
    table: {
      widths: [half, pageText - half],
      rows: [
        [
          [
            {
              runs: [{ t: unit.toUpperCase(), b: true, sz: 12 }],
              align: 'center',
              after: 0,
            },
            {
              runs: [{ t: '_______', b: true, sz: 12 }],
              align: 'center',
              after: 6,
            },
            {
              runs: [{ t: 'Số: ……/ĐN-BTC', sz: 13 }],
              align: 'center',
              after: 0,
            },
          ],
          [
            {
              runs: [
                { t: 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', b: true, sz: 12 },
              ],
              align: 'center',
              after: 0,
            },
            {
              runs: [
                { t: 'Độc lập - Tự do - Hạnh phúc', b: true, u: true, sz: 13 },
              ],
              align: 'center',
              after: 6,
            },
            {
              runs: [
                { t: '……………, ngày …… tháng …… năm 20……', i: true, sz: 13 },
              ],
              align: 'center',
              after: 0,
            },
          ],
        ],
      ],
    },
  };

  const distances: Block = {
    table: {
      borders: true,
      header: true,
      widths: [567, 2000, 1300, 1987, 1700, 1800],
      rows: [
        [
          'TT',
          'Cự ly',
          'Chiều dài (km)',
          'Lệ phí',
          'Số VĐV tối đa',
          'Tuổi tối thiểu',
        ],
        ...r.distances.map((d, i) => [
          { runs: String(i + 1), align: 'center' as const, after: 0 },
          d.name,
          { runs: km(d.distanceKm), align: 'center' as const, after: 0 },
          { runs: money(d.entryFee), align: 'right' as const, after: 0 },
          {
            runs: d.capacity?.toLocaleString('vi-VN') ?? 'Chưa đặt',
            align: 'center' as const,
            after: 0,
          },
          {
            runs: d.minAge ? d.minAge + ' tuổi' : 'Chưa đặt',
            align: 'center' as const,
            after: 0,
          },
        ]),
      ],
    },
  };

  const perDistance = r.distances.flatMap((d, i): Block[] => [
    heading(`3.${i + 1}. Cự ly ${d.name} (${km(d.distanceKm)} km)`),
    item(
      'Bản đồ tuyến (GPX)',
      d.gpxFileUrl
        ? 'Đã đính kèm trong cấu hình tuyến trên hệ thống Sprinthub'
        : 'Chưa có',
    ),
    item(
      'Nhóm tuổi',
      d.ageGroups.length
        ? d.ageGroups
            .map(
              (a) =>
                `${a.label} (${a.minAge}–${a.maxAge} tuổi, ${a.genderCategory ? gender[a.genderCategory] : 'chung'})`,
            )
            .join('; ')
        : 'Không chia nhóm',
    ),
    item(
      'Đợt xuất phát',
      d.startWaves.length
        ? d.startWaves
            .map((w) => `${w.name}: ${when(w.scheduledStartTime)}`)
            .join('; ')
        : 'Chưa ấn định',
    ),
    ...(d.checkpoints.length
      ? [
          {
            table: {
              borders: true,
              header: true,
              widths: [567, 3387, 1700, 3700],
              rows: [
                ['TT', 'Trạm', 'Km tích lũy', 'Thời gian giới hạn (COT)'],
                ...d.checkpoints.map((p) => {
                  const cot = cutoffMinutes(p.cutoffDurationSeconds);
                  return [
                    {
                      runs: String(p.sequenceOrder),
                      align: 'center' as const,
                      after: 0,
                    },
                    p.name ?? p.checkpointType,
                    {
                      runs: km(p.cumulativeDistanceKm),
                      align: 'center' as const,
                      after: 0,
                    },
                    {
                      runs:
                        cot == null
                          ? 'Không giới hạn'
                          : `${cot} phút từ giờ xuất phát`,
                      align: 'center' as const,
                      after: 0,
                    },
                  ];
                }),
              ],
            },
          },
        ]
      : []),
  ]);

  return [
    top,
    {
      runs: [{ t: 'ĐƠN ĐỀ NGHỊ', b: true, sz: 14 }],
      align: 'center',
      before: 18,
      after: 0,
    },
    {
      runs: [{ t: 'Cấp phép tổ chức giải chạy ' + r.name, b: true, sz: 14 }],
      align: 'center',
      after: 18,
    },
    {
      runs: [
        { t: 'Kính gửi: ' },
        { t: 'Sở Văn hóa, Thể thao và Du lịch tỉnh/thành phố ……………', b: true },
      ],
      align: 'center',
      after: 12,
    },
    {
      runs: 'Căn cứ Luật Thể dục, thể thao ngày 29 tháng 11 năm 2006;',
      indent: true,
      after: 0,
    },
    {
      runs: 'Căn cứ Luật sửa đổi, bổ sung một số điều của Luật Thể dục, thể thao ngày 14 tháng 6 năm 2018;',
      indent: true,
      after: 0,
    },
    {
      runs: `Căn cứ Điều lệ giải ${r.name} (phiên bản ${r.rulesVersion ?? '……'}),`,
      indent: true,
    },
    {
      runs: `${unit} kính đề nghị Quý Sở xem xét, cấp phép tổ chức giải chạy với các nội dung sau:`,
      indent: true,
    },

    heading('I. THÔNG TIN ĐƠN VỊ TỔ CHỨC'),
    item('Tên đơn vị', unit),
    item('Người đại diện', representative || '……………'),
    item('Thông tin liên hệ', r.contactInfo ?? '……………'),

    heading('II. THÔNG TIN GIẢI CHẠY'),
    item('Tên giải', r.name),
    ...(r.description ? [item('Mục đích, nội dung', r.description)] : []),
    item('Thời gian tổ chức', when(r.eventDate)),
    item('Địa điểm', r.location ?? '……………'),
    item(
      'Quy mô dự kiến',
      (r.expectedParticipants?.toLocaleString('vi-VN') ?? '……') +
        ' vận động viên',
    ),
    item(
      'Thời gian nhận đăng ký',
      `từ ${when(r.registrationOpensAt)} đến ${when(r.registrationDeadline)}`,
    ),
    item(
      'Điều lệ giải',
      `phiên bản ${r.rulesVersion ?? '……'}, công bố tại ${r.rulesUrl ?? '……'}`,
    ),
    item(
      'Thời hạn tiếp nhận khiếu nại kết quả',
      `${r.complaintWindowHours} giờ sau khi công bố`,
    ),

    heading('III. CỰ LY VÀ PHƯƠNG ÁN CHUYÊN MÔN'),
    distances,
    ...perDistance,
    {
      runs: 'Thời gian giới hạn (COT) tại mỗi trạm được tính từ giờ súng thực tế của đợt xuất phát của từng vận động viên. Vận động viên qua trạm đúng hạn được tiếp tục thi đấu.',
      indent: true,
      before: 6,
    },

    heading('IV. CAM KẾT CỦA ĐƠN VỊ TỔ CHỨC'),
    { runs: `${unit} cam kết:`, indent: true, after: 3 },
    {
      runs: '1. Tổ chức giải đúng nội dung đã đề nghị và điều lệ đã công bố; chấp hành quy định của pháp luật về thể dục, thể thao, an ninh trật tự, an toàn giao thông, y tế và vệ sinh môi trường.',
      indent: true,
      after: 3,
    },
    {
      runs: '2. Bố trí lực lượng y tế, cứu hộ, nước uống và phương án bảo đảm an toàn cho vận động viên trên toàn tuyến.',
      indent: true,
      after: 3,
    },
    {
      runs: '3. Chịu hoàn toàn trách nhiệm trước pháp luật về tính trung thực của hồ sơ này và các văn bản xác nhận kèm theo.',
      indent: true,
    },
    {
      runs: 'Kính đề nghị Quý Sở xem xét, cấp phép./.',
      indent: true,
      before: 6,
      after: 12,
    },

    {
      table: {
        widths: [half, pageText - half],
        rows: [
          [
            [
              {
                runs: [{ t: 'Nơi nhận:', b: true, i: true, sz: 12 }],
                align: 'left',
                after: 0,
              },
              { runs: [{ t: '- Như trên;', sz: 11 }], align: 'left', after: 0 },
              {
                runs: [{ t: '- Lưu: VT, BTC.', sz: 11 }],
                align: 'left',
                after: 0,
              },
            ],
            [
              {
                runs: [{ t: 'ĐẠI DIỆN ĐƠN VỊ TỔ CHỨC', b: true }],
                align: 'center',
                after: 0,
              },
              {
                runs: [
                  { t: '(Ký, ghi rõ họ tên và đóng dấu)', i: true, sz: 12 },
                ],
                align: 'center',
                after: 72,
              },
              {
                runs: [{ t: representative || '……………', b: true }],
                align: 'center',
                after: 0,
              },
            ],
          ],
        ],
      },
    },

    {
      runs: [{ t: 'XÁC NHẬN CỦA CƠ QUAN CÓ THẨM QUYỀN', b: true }],
      align: 'center',
      before: 24,
      keep: true,
    },
    {
      runs: [{ t: '(Ý kiến, ký tên và đóng dấu)', i: true, sz: 12 }],
      align: 'center',
      after: 96,
    },
  ];
}
