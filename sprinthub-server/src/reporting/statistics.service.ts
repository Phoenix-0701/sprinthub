import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import Excel from 'exceljs';
import { PrismaService } from '../prisma/prisma.service.js';
import { authorizeRace } from './access.js';
import { writePdf } from './pdf.js';
import type { StatsQuery, ReportQuery } from './dto.js';
const labels = {
  registered: 'Đăng ký',
  approved: 'Đã duyệt',
  pending: 'Chờ duyệt',
  canceled: 'Đã hủy',
  rejected: 'Từ chối',
  paid: 'Đã thanh toán',
  paymentPending: 'Chờ thanh toán',
  kitCollected: 'Đã phát kit',
  kitPending: 'Đủ điều kiện chờ nhận kit',
  started: 'Đã xuất phát',
  finished: 'FINISHED',
  dns: 'DNS',
  dnf: 'DNF',
  dsq: 'DSQ',
  waveCanceled: 'Mất lượt do BTC hủy wave',
  needsVerification: 'Chờ xác minh',
} as const;
type Counts = Record<keyof typeof labels, number>;
type Group = Counts & {
  distanceId: string;
  gender: string | null;
  ageGroupId: string | null;
  ageGroup: string | null;
};
const keys = Object.keys(labels) as (keyof Counts)[];
const pct = (c: Counts) =>
  c.started ? Math.round((10000 * c.finished) / c.started) / 100 : null;
@Injectable()
export class StatisticsService {
  constructor(
    @Inject(PrismaService) private db: PrismaService,
    @Inject(ConfigService) private config: ConfigService,
  ) {}
  summary(user: string, raceId: string, q: StatsQuery, exporting = false) {
    return this.db.$transaction(
      async (tx) => {
        const race = await authorizeRace(
          tx,
          raceId,
          user,
          exporting ? undefined : 'VIEW_STATISTICS',
        );
        const distances = await tx.raceDistance.findMany({
          where: {
            raceId,
            id: q.maCuLy,
            startWaves: q.maWave ? { some: { id: q.maWave } } : undefined,
            ageGroups: q.maNhomTuoi
              ? { some: { id: q.maNhomTuoi } }
              : undefined,
          },
          select: {
            id: true,
            name: true,
            currentLeaderboardVersion: {
              select: { versionNumber: true, status: true },
            },
          },
          orderBy: { id: 'asc' },
        });
        const conditions = [Prisma.sql`o.race_id=${raceId}`];
        if (q.maCuLy) conditions.push(Prisma.sql`e.distance_id=${q.maCuLy}`);
        if (q.maWave)
          conditions.push(
            Prisma.sql`coalesce(a.wave_id_snapshot,o.wave_id)=${q.maWave}`,
          );
        if (q.maNhomTuoi)
          conditions.push(
            Prisma.sql`coalesce(a.age_group_id_snapshot,o.age_group_id_snapshot)=${q.maNhomTuoi}`,
          );
        if (q.gioiTinh)
          conditions.push(
            Prisma.sql`coalesce(a.gender_category_snapshot,o.gender_category_snapshot)::text=${q.gioiTinh}`,
          );
        // Mirror the kit handover checks, including an active chip and consent.
        // For legacy rows use the race date in Vietnam, as runnerAge() does.
        const groups = await tx.$queryRaw<Group[]>`
        SELECT e.distance_id AS "distanceId",coalesce(a.gender_category_snapshot,o.gender_category_snapshot)::text AS gender,
        coalesce(a.age_group_id_snapshot,o.age_group_id_snapshot) AS "ageGroupId",coalesce(max(ag.label),max(coalesce(a.age_group_label_snapshot,o.age_group_label_snapshot))) AS "ageGroup",
        count(*)::int AS registered,
        count(*) FILTER(WHERE o.approval_status='APPROVED')::int AS approved,
        count(*) FILTER(WHERE o.approval_status='PENDING')::int AS pending,
        count(*) FILTER(WHERE o.approval_status='CANCELED')::int AS canceled,
        count(*) FILTER(WHERE o.approval_status='REJECTED')::int AS rejected,
        count(*) FILTER(WHERE o.payment_status='PAID')::int AS paid,
        count(*) FILTER(WHERE o.payment_status='PAYMENT_PENDING')::int AS "paymentPending",
        count(*) FILTER(WHERE o.race_kit_status='RACE_KIT_COLLECTED')::int AS "kitCollected",
        count(*) FILTER(WHERE o.race_kit_status='NOT_COLLECTED' AND o.approval_status='APPROVED' AND o.payment_status='PAID'
            AND r.status NOT IN ('CANCELED','COMPLETED') AND d.timing_closed_at IS NULL AND d.timing_canceled_at IS NULL
            AND w.status IN ('SCHEDULED','READY') AND w.gun_start_time IS NULL
            AND (age.years>=18 OR (age.years<18 AND o.guardian_consent_verified_at IS NOT NULL
              AND o.guardian_name<>'' AND o.guardian_phone<>'' AND o.guardian_relation<>''))
            AND EXISTS(SELECT 1 FROM chip_assignments ca JOIN rfid_chips c ON c.chip_id=ca.chip_id
              WHERE ca.registration_id=o.id AND ca.unassigned_at IS NULL AND c.status='ASSIGNED'))::int AS "kitPending",
          count(*) FILTER(WHERE o.approval_status='APPROVED' AND w.status<>'CANCELED' AND w.gun_start_time IS NOT NULL
            AND (a.competition_status IS NULL OR a.competition_status NOT IN ('DNS','WAVE_CANCELED'))
            AND EXISTS(SELECT 1 FROM chip_assignments ca JOIN checkpoint_scans sc ON sc.chip_id=ca.chip_id JOIN checkpoints cp ON cp.id=sc.checkpoint_id
          WHERE ca.registration_id=e.registration_id AND cp.distance_id=e.distance_id AND cp.checkpoint_type='START' AND sc.raw_timestamp>=w.gun_start_time AND sc.passage_status IN ('VALID','MANUALLY_ADDED','OVERRIDDEN') AND NOT sc.is_abnormal))::int AS started,
        count(*) FILTER(WHERE a.competition_status='FINISHED')::int AS finished,
        count(*) FILTER(WHERE a.competition_status='DNS')::int AS dns,
        count(*) FILTER(WHERE a.competition_status='DNF')::int AS dnf,
        count(*) FILTER(WHERE a.competition_status='DSQ')::int AS dsq,
        count(*) FILTER(WHERE a.competition_status='WAVE_CANCELED')::int AS "waveCanceled",
        count(*) FILTER(WHERE a.competition_status IN ('NEEDS_VERIFICATION','DNS_PROPOSED','DNF_PROPOSED'))::int AS "needsVerification"
        FROM registration_entries e JOIN registration_orders o ON o.id=e.registration_id JOIN race_distances d ON d.id=e.distance_id
        LEFT JOIN leaderboard_entries le ON le.registration_id=e.registration_id AND le.leaderboard_version_id=d.current_leaderboard_version_id
        LEFT JOIN athlete_results a ON a.id=le.athlete_result_id
          JOIN races r ON r.id=o.race_id JOIN users u ON u.id=e.runner_id
          CROSS JOIN LATERAL (SELECT coalesce(o.age_on_race_day_snapshot, extract(year FROM age((r.event_date+interval '7 hours')::date,u.date_of_birth))::int) AS years) age
          LEFT JOIN start_waves w ON w.id=o.wave_id AND w.distance_id=e.distance_id
          LEFT JOIN age_groups ag ON ag.id=coalesce(a.age_group_id_snapshot,o.age_group_id_snapshot) AND ag.distance_id=e.distance_id
        WHERE ${Prisma.join(conditions, ' AND ')} GROUP BY 1,2,3 ORDER BY 1,2,3`;
        // T2: số đơn mới theo tuần (giờ Việt Nam, tuần bắt đầu thứ Hai).
        const weekly = await tx.$queryRaw<{ week: string; count: number }[]>`
        SELECT to_char(date_trunc('week', o.created_at + interval '7 hours'),'YYYY-MM-DD') AS week, count(*)::int AS count
        FROM registration_entries e JOIN registration_orders o ON o.id=e.registration_id JOIN race_distances d ON d.id=e.distance_id
        LEFT JOIN leaderboard_entries le ON le.registration_id=e.registration_id AND le.leaderboard_version_id=d.current_leaderboard_version_id
        LEFT JOIN athlete_results a ON a.id=le.athlete_result_id
        WHERE ${Prisma.join(conditions, ' AND ')} GROUP BY 1 ORDER BY 1`;
        const totals = Object.fromEntries(
          keys.map((k) => [k, groups.reduce((s, g) => s + g[k], 0)]),
        ) as Counts;
        return {
          raceName: race.name,
          asOf: new Date().toISOString(),
          filters: {
            maCuLy: q.maCuLy,
            maWave: q.maWave,
            maNhomTuoi: q.maNhomTuoi,
            gioiTinh: q.gioiTinh,
          },
          versions: distances,
          totals: { ...totals, completionPercent: pct(totals) },
          groups: groups.map((g) => ({ ...g, completionPercent: pct(g) })),
          dangKyTheoTuan: weekly.map((w) => ({
            tuanBatDau: w.week,
            soDon: w.count,
          })),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  async export(user: string, race: string, q: ReportQuery) {
    const s = await this.summary(user, race, q, true);
    const names = new Map(s.versions.map((v) => [v.id, v.name]));
    const info = [
      ['Giải', s.raceName],
      ['Thời điểm xuất (UTC)', s.asOf],
      ['Bộ lọc', JSON.stringify(s.filters)],
      ...s.versions.map((d) => [
        d.name,
        d.currentLeaderboardVersion
          ? 'v' +
            d.currentLeaderboardVersion.versionNumber +
            ' ' +
            d.currentLeaderboardVersion.status
          : 'Chưa có bảng',
      ]),
    ];
    const metrics = [
      ...keys.map((k) => [labels[k], s.totals[k]]),
      ['Hoàn thành (% số xuất phát)', s.totals.completionPercent ?? '—'],
    ];
    const headers = [
      'Cự ly',
      'Giới tính',
      'Nhóm tuổi',
      ...keys.map((k) => labels[k]),
      'Hoàn thành (%)',
    ];
    const rows = s.groups.map((g) => [
      names.get(g.distanceId) ?? g.distanceId,
      g.gender ?? '—',
      g.ageGroup ?? '—',
      ...keys.map((k) => g[k]),
      g.completionPercent ?? '—',
    ]);
    if (q.format === 'excel') {
      const wb = new Excel.Workbook();
      const overview = wb.addWorksheet('Tổng quan');
      overview.addRows([...info, [], ...metrics]);
      overview.getColumn(1).width = 34;
      overview.getColumn(2).width = 48;
      const sheet = wb.addWorksheet('Phân nhóm');
      sheet.addRow(headers);
      sheet.addRows(rows);
      sheet.getRow(1).font = { bold: true };
      sheet.columns.forEach((c) => {
        c.width = 19;
      });
      return Buffer.from(await wb.xlsx.writeBuffer());
    }
    return writePdf(this.config.get('RESULT_CERT_FONT_PATH'), (pdf) => {
      pdf.fontSize(19).text('Báo cáo thống kê giải chạy');
      pdf.fontSize(11);
      for (const [key, value] of [...info, ...metrics])
        pdf.text(key + ' · ' + value);
      for (const row of rows) {
        pdf.moveDown();
        pdf.fontSize(13).text(row.slice(0, 3).join(' · '));
        pdf.fontSize(10);
        for (let i = 3; i < headers.length; i++)
          pdf.text(headers[i] + ' · ' + row[i]);
      }
    });
  }
}
