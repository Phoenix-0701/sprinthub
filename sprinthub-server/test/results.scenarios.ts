import { randomUUID } from 'node:crypto';
import { ResultWorker } from '../src/results/result-worker.js';
import { timingFixture } from './timing.scenarios.js';
import type { registrationFixture } from './registration.scenarios.js';
import {
  reportingScenarios,
  data as layout,
  png,
} from './reporting.scenarios.js';
export function resultFixture(setup: ReturnType<typeof registrationFixture>) {
  return async function fixture(
    missing = false,
    activePeer?: Parameters<typeof registrationFixture>[1],
  ) {
    const s = await timingFixture(setup)(),
      chip = randomUUID(),
      reg = await s.register(s.other, chip);
    let peer: { id: string; token: string } | undefined;
    if (activePeer) {
      const runner = await activePeer('peer@uc10.invalid');
      await s.prisma.user.update({
        where: { id: runner.user.id },
        data: { gender: 'MALE', dateOfBirth: new Date('1998-08-20') },
      });
      const token = 'Bearer ' + runner.session.accessToken;
      peer = { id: await s.register(token, 'other-chip'), token };
    }
    await s.ready(s.start);
    await s.ready(s.finish);
    await s.gun().expect(200);
    const gun = Date.now() - 120000;
    await s.adjust(gun).expect(200);
    if (!missing)
      await s.live(s.start, randomUUID(), chip, gun + 500).expect(200);
    await s.live(s.finish, randomUUID(), chip, gun + 60000).expect(200);
    if (peer) {
      await s.live(s.start, randomUUID(), 'other-chip', gun + 1000).expect(200);
      await s
        .live(s.finish, randomUUID(), 'other-chip', gun + 61000)
        .expect(200);
    }
    await s.close().expect(200);
    const result = (await s.result(reg)).id,
      board = (
        await s.prisma.leaderboardVersion.findFirstOrThrow({
          where: { distanceId: s.dist.id },
        })
      ).id;
    const bp = s.base + '/organizer/result-boards/' + board;
    const verify = (token = s.auth) =>
      s.http
        .post(s.operator + '/result-boards/' + board + '/verify')
        .set('Authorization', token);
    const finalize = (token = s.auth, body: object = {}) =>
      s.http
        .post(bp + '/finalize')
        .set('Authorization', token)
        .send(body);
    const publish = () =>
      s.http.post(bp + '/publish').set('Authorization', s.auth);
    const dp = s.base + '/runner/disputes',
      create = (token = s.other) =>
        s.http
          .post(dp)
          .set('Authorization', token)
          .field('maKQ_VDV', result)
          .field('loaiKhieuNai', 'TIMING')
          .field('moTa', 'Kiểm tra thời gian')
          .attach('tepMinhChungs[]', Buffer.from('chung-cu'), 'log.txt');
    const decide = (
      id: string,
      quyetDinh: string,
      change?: object,
      token = s.auth,
    ) =>
      s.http
        .post(s.operator + '/disputes/' + id + '/resolve')
        .set('Authorization', token)
        .send({
          quyetDinh,
          lyDoQuyetDinh: 'Đối chiếu bằng chứng',
          duLieuDeXuatSua: change,
        });
    const detail = (id: string, token = s.other) =>
      s.http.get(s.base + '/disputes/' + id).set('Authorization', token);
    const correct = (
      version: number,
      change: object,
      key = randomUUID(),
      dispute?: string,
    ) =>
      s.http
        .post(s.base + '/organizer/distances/' + s.dist.id + '/corrections')
        .set('Authorization', s.auth)
        .set('Idempotency-Key', key)
        .send({
          expectedVersion: version,
          thayDoi: change,
          maKhieuNai: dispute,
          lyDoHieuChinh: 'Theo biên bản',
        });
    return {
      ...s,
      reg,
      peer,
      gunTime: gun,
      resultId: result,
      board,
      verify,
      finalize,
      publish,
      dp,
      create,
      decide,
      detail,
      correct,
    };
  };
}
export function resultScenarios(
  setup: ReturnType<typeof registrationFixture>,
  env: Parameters<typeof registrationFixture>[0],
  active: Parameters<typeof registrationFixture>[1],
) {
  const fixture = resultFixture(setup);
  reportingScenarios(fixture, env, active);
  it('P1-01: a former organizer cannot replay a cached correction', async () => {
    const s = await fixture();
    await s.verify().expect(200);
    await s.ready(s.start);
    await s.ready(s.finish);
    await s.finalize().expect(200);
    const key = randomUUID();
    const change = {
      action: 'UPDATE_STATION_TIME',
      maDangKy: s.reg,
      maTram: s.finish.id,
      timestampMoi: new Date(s.gunTime + 65000).toISOString(),
    };
    const first = await s.correct(1, change, key).expect(201);
    expect((await s.correct(1, change, key).expect(201)).body).toEqual(
      first.body,
    );
    await s.prisma.organizer.create({ data: { id: s.b.user.id } });
    await s.prisma.race.update({
      where: { id: s.race.id },
      data: { organizerId: s.b.user.id },
    });
    await s.correct(1, change, key).expect(404);
  }, 30000);
  it('P1-03: an API read only expires NEED_INFO after its UTC deadline, including audit and outbox', async () => {
    const s = await fixture();
    await s.verify().expect(200);
    await s.ready(s.start);
    await s.ready(s.finish);
    await s.finalize().expect(200);
    const id = (await s.create().expect(201)).body.maKhieuNai;
    await s.decide(id, 'NEED_INFO').expect(200);
    await s.prisma.complaintOrder.update({
      where: { id },
      data: { needInfoDeadline: new Date(Date.now() + 3600000) },
    });
    try {
      await s.prisma.$executeRawUnsafe("SET TIME ZONE 'Asia/Ho_Chi_Minh'");
      expect((await s.detail(id).expect(200)).body.ttXuLy).toBe('NEED_INFO');
      await s.prisma.complaintOrder.update({
        where: { id },
        data: { needInfoDeadline: new Date(Date.now() - 1000) },
      });
      const start = Date.now() - 1000;
      expect((await s.detail(id).expect(200)).body.ttXuLy).toBe(
        'EXPIRED_CLOSED',
      );
      await s.detail(id).expect(200);
      const order = await s.prisma.complaintOrder.findUniqueOrThrow({
        where: { id },
      });
      const log = await s.prisma.auditLog.findMany({
        where: { entityId: id, action: 'EXPIRE_NEED_INFO' },
      });
      const notice = await s.prisma.outboxJob.findUniqueOrThrow({
        where: { deduplicationKey: 'dispute-expired:' + id },
      });
      expect(log).toHaveLength(1);
      for (const at of [
        order.resolvedAt!,
        log[0].createdAt,
        notice.updatedAt,
      ]) {
        expect(+at).toBeGreaterThanOrEqual(start);
        expect(+at).toBeLessThanOrEqual(Date.now() + 1000);
      }
    } finally {
      await s.prisma.$executeRawUnsafe("SET TIME ZONE 'UTC'");
    }
  }, 30000);
  it('P1+K05: reject a provisional board with a missing approved runner', async () => {
    const s = await fixture(false, active);
    const row = await s.prisma.leaderboardEntry.findFirstOrThrow({
      where: { registrationId: s.peer!.id },
    });
    await s.prisma.$transaction([
      s.prisma.leaderboardEntry.delete({
        where: { athleteResultId: row.athleteResultId },
      }),
      s.prisma.athleteResult.delete({ where: { id: row.athleteResultId } }),
    ]);
    expect((await s.verify().expect(409)).body.code).toBe(
      'RESULT_ROSTER_MISMATCH',
    );
    expect(await s.prisma.leaderboardVersion.count()).toBe(1);
  }, 30000);
  it('P1+K05: manually supplementing an invalid read keeps the original evidence only in history', async () => {
    const s = await fixture(false, active);
    const where = { checkpointId: s.start.id, chipId: { not: 'other-chip' } };
    const original = await s.prisma.checkpointScan.findFirstOrThrow({ where });
    expect(original.selectedRawReadId).toBeTruthy();
    await s.prisma.checkpointScan.updateMany({
      where,
      data: { passageStatus: 'INVALID', isAbnormal: true },
    });
    await s.http
      .put(s.operator + '/results/' + s.resultId + '/resolve-anomaly')
      .set('Authorization', s.auth)
      .send({
        action: 'SUPPLEMENT_STATION_TIME',
        maTram: s.start.id,
        timestampBoSung: new Date(s.gunTime + 5000).toISOString(),
        lyDo: 'Đối chiếu sổ trạm',
      })
      .expect(200);
    expect(await s.prisma.checkpointScan.findFirst({ where })).toMatchObject({
      passageStatus: 'MANUALLY_ADDED',
      syncSource: 'MANUAL_BACKUP',
      selectedRawReadId: null,
    });
    expect(
      await s.prisma.auditLog.findFirst({
        where: { action: 'REPLACE_INVALID_PASSAGE' },
      }),
    ).toMatchObject({
      beforeData: { selectedRawReadId: original.selectedRawReadId },
      afterData: { selectedRawReadId: null },
    });
    expect(
      await s.prisma.rawChipRead.count({
        where: { id: original.selectedRawReadId! },
      }),
    ).toBe(1);
    const readLog = async (id: string) => {
      const res = await s.http
        .get(s.operator + '/registrations/' + id + '/read-logs')
        .set('Authorization', s.auth)
        .expect(200);
      return res.body.auditLog.filter(
        (item: { action: string }) => item.action === 'REPLACE_INVALID_PASSAGE',
      );
    };
    const saved = await s.prisma.checkpointScan.findFirstOrThrow({ where });
    expect(await readLog(s.reg)).toMatchObject([
      {
        entityId: original.scanCode,
        beforeData: { selectedRawReadId: original.selectedRawReadId },
        afterData: { registrationId: s.reg, scanCode: saved.scanCode },
      },
    ]);
    // A historical entry lacks registrationId. An unrelated code must not match.
    for (const code of [saved.scanCode, randomUUID()]) {
      await s.prisma.auditLog.create({
        data: {
          entityType: 'CHECKPOINT_SCAN',
          action: 'REPLACE_INVALID_PASSAGE',
          entityId: original.scanCode,
          afterData: {
            scanCode: code,
            chipId: saved.chipId,
            checkpointId: s.start.id,
          },
        },
      });
    }
    expect(await readLog(s.reg)).toHaveLength(2);
    expect(await readLog(s.peer!.id)).toHaveLength(0);
  }, 30000);
  it('P0-01: rounded rankings skip the position after two tied finishers', async () => {
    const s = await timingFixture(setup)();
    const tokens = [s.auth, s.other];
    for (const email of ['c@rank.invalid', 'd@rank.invalid']) {
      const runner = await active(email);
      await s.prisma.user.update({
        where: { id: runner.user.id },
        data: { gender: 'MALE', dateOfBirth: new Date('1998-08-20') },
      });
      tokens.push('Bearer ' + runner.session.accessToken);
    }
    const orders: string[] = [];
    for (const [i, token] of tokens.entries())
      orders.push(await s.register(token, 'RANK-' + i));
    await s.ready(s.start);
    await s.ready(s.finish);
    await s.gun().expect(200);
    const gun = Date.now() - 120000;
    await s.adjust(gun).expect(200);
    for (const [i, ms] of [30000, 31001, 31999, 32001].entries()) {
      await s.live(s.start, randomUUID(), 'RANK-' + i, gun + 1000).expect(200);
      await s.live(s.finish, randomUUID(), 'RANK-' + i, gun + ms).expect(200);
    }
    const rows = await Promise.all(orders.map((id) => s.result(id)));
    expect(rows.map((r) => r.gunTimeSeconds)).toEqual([30, 32, 32, 33]);
    expect(rows.map((r) => r.genderRank)).toEqual([1, 2, 2, 4]);
    expect(rows.map((r) => r.ageGroupRank)).toEqual([1, 2, 2, 4]);
  }, 40000);
  it('P0-03: runner projection, reviewer scope and explicit re-review on a newer version', async () => {
    const s = await fixture(false, active),
      staff = await active('handler@uc10.invalid');
    const token = 'Bearer ' + staff.session.accessToken;
    await s.verify().expect(200);
    await s.ready(s.start);
    await s.ready(s.finish);
    await s.finalize().expect(200);
    const id = (await s.create().expect(201)).body.maKhieuNai;
    await s.detail(id, token).expect(404);
    await s.prisma.raceStaff.create({
      data: {
        id: staff.user.id,
        title: 'TECHNICAL_SPECIALIST',
        technicalSpecialist: { create: {} },
        assignments: {
          create: { raceId: s.race.id, grantedRights: ['HANDLE_COMPLAINTS'] },
        },
      },
    });
    const swap = {
      action: 'SWAP_OR_REBIND_CHIP_BIB',
      maDangKyA: s.reg,
      maChipMoiA: 'chip-one',
      maDangKyB: s.peer!.id,
      maChipMoiB: 'other-chip',
    };
    await s.decide(id, 'ACCEPTED', swap, token).expect(200);
    await s.detail(id, s.peer!.token).expect(404);
    const visible = (await s.detail(id).expect(200)).body;
    expect(JSON.stringify(visible)).not.toContain(s.peer!.id);
    expect(visible.duLieuDeXuatSua).toEqual({ action: swap.action });
    expect(visible.phienBanKhieuNai).toBe(1);
    expect(JSON.stringify(visible)).not.toMatch(
      /other-chip|other-registration|afterData|maChipMoi|actorUserId/,
    );
    for (const actor of [s.auth, token]) {
      const internal = (await s.detail(id, actor).expect(200)).body;
      expect(internal.duLieuDeXuatSua).toEqual(swap);
      expect(internal.lichSu.at(-1).afterData.change).toEqual(swap);
    }
    const at = (sec: number) => ({
      action: 'UPDATE_STATION_TIME',
      maDangKy: s.reg,
      maTram: s.finish.id,
      timestampMoi: new Date(s.gunTime + sec * 1000).toISOString(),
    });
    await s.correct(1, at(61)).expect(201);
    expect(
      (await s.correct(2, swap, randomUUID(), id).expect(409)).body.code,
    ).toBe('DISPUTE_VERSION_CONFLICT');
    await s.decide(id, 'ACCEPTED', at(62)).expect(409);
    expect((await s.detail(id).expect(200)).body).toMatchObject({
      phienBanKhieuNai: 1,
      phienBanHienHanh: 2,
      phienBanDaDoiChieu: 1,
    });
    await s.http
      .post(s.operator + '/disputes/' + id + '/resolve')
      .set('Authorization', token)
      .send({
        quyetDinh: 'ACCEPTED',
        phienBanDaDoiChieu: 2,
        lyDoQuyetDinh: 'Đã kiểm tra lại',
        duLieuDeXuatSua: at(62),
      })
      .expect(200);
    await s.correct(2, at(62), randomUUID(), id).expect(201);
    expect((await s.detail(id).expect(200)).body.ttXuLy).toBe('ACCEPTED');
  }, 40000);
  it('UC09-10 review: scope, raw evidence, override, forced finalization and 13 Swagger operations', async () => {
    const s = await fixture(true);
    const doc = (await s.http.get('/docs-json').expect(200)).body;
    const operations = Object.values(
      doc.paths as Record<
        string,
        Record<string, { tags?: string[]; summary: string }>
      >,
    )
      .flatMap(Object.values)
      .filter((o) => o.tags?.includes('Thành tích, khiếu nại & hiệu chỉnh'));
    expect(
      operations
        .map((o) => o.summary.split(' ')[0])
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual([
      ...Array.from({ length: 13 }, (_, i) => 'API-' + (65 + i)),
      'API-91',
    ]);
    const p = s.operator + '/distances/' + s.dist.id;
    await s.http
      .post(p + '/recalculate')
      .set('Authorization', s.other)
      .expect(404);
    const rows = await s.http
      .get(p + '/anomalies')
      .query({ flagType: 'MISSING_START' })
      .set('Authorization', s.auth)
      .expect(200);
    expect(rows.body.items[0].maKQ_VDV).toBe(s.resultId);
    expect(
      (
        await s.http
          .get(s.operator + '/registrations/' + s.reg + '/read-logs')
          .set('Authorization', s.auth)
          .expect(200)
      ).body.luotDocGoc,
    ).toHaveLength(1);
    expect((await s.verify().expect(409)).body.code).toBe(
      'UNRESOLVED_ANOMALIES_REMAIN',
    );
    const staff = await active('official@uc10.invalid'),
      token = 'Bearer ' + staff.session.accessToken;
    await s.prisma.raceStaff.create({
      data: {
        id: staff.user.id,
        title: 'TECHNICAL_SPECIALIST',
        technicalSpecialist: { create: {} },
      },
    });
    await s.prisma.staffAssignment.create({
      data: {
        staffId: staff.user.id,
        raceId: s.race.id,
        grantedRights: ['VERIFY_ANOMALIES'],
      },
    });
    const resolve = (body: object) =>
      s.http
        .put(s.operator + '/results/' + s.resultId + '/resolve-anomaly')
        .set('Authorization', token)
        .send(body);
    await resolve({ action: 'SET_DSQ', lyDo: 'x' }).expect(403);
    const confirm = { action: 'CONFIRM_FINISHED', lyDo: 'Kiểm tra phiếu trạm' };
    expect((await resolve(confirm).expect(409)).body.code).toBe(
      'FINISH_TIMING_REQUIRED',
    );
    expect(await s.result(s.reg)).toMatchObject({
      competitionStatus: 'NEEDS_VERIFICATION',
      genderRank: null,
      ageGroupRank: null,
    });
    const statistics = () =>
      s.http
        .get(s.operator + '/races/' + s.race.id + '/statistics')
        .set('Authorization', s.auth);
    expect((await statistics().expect(200)).body.totals).toMatchObject({
      started: 0,
      finished: 0,
    });
    await resolve({
      action: 'SUPPLEMENT_STATION_TIME',
      maTram: s.start.id,
      timestampBoSung: new Date(s.gunTime + 12000).toISOString(),
      lyDo: 'Phiếu trạm',
    }).expect(200);
    await s.http
      .post(p + '/recalculate')
      .set('Authorization', token)
      .expect(200);
    expect(await s.result(s.reg)).toMatchObject({
      competitionStatus: 'FINISHED',
      gunTimeSeconds: 60,
      chipTimeSeconds: 48,
      genderRank: 1,
      ageGroupRank: 1,
    });
    await resolve(confirm).expect(200);
    expect((await statistics().expect(200)).body.totals).toMatchObject({
      started: 1,
      finished: 1,
    });
    await s.verify(token).expect(200);
    await s.finalize(token).expect(403);
    expect((await s.finalize().expect(409)).body.code).toBe(
      'INCOMPLETE_STATION_SYNC',
    );
    await s.finalize(s.auth, { chotBatChap: true }).expect(400);
    await s
      .finalize(s.auth, {
        chotBatChap: true,
        lyDoChotBatChap: 'Thiếu heartbeat sau đóng',
      })
      .expect(200);
    expect(
      (
        await s.http
          .post(p + '/recalculate')
          .set('Authorization', s.auth)
          .expect(409)
      ).body.code,
    ).toBe('RESULT_BOARD_LOCKED_USE_CORRECTION');
    await s.publish().expect(200);
  }, 40000);
  it('rejects inherited temporary starts before verification and in a published correction', async () => {
    const s = await fixture(true);
    // This is the row produced by an older CONFIRM_FINISHED on a missing START.
    await s.prisma.athleteResult.update({
      where: { id: s.resultId },
      data: {
        competitionStatus: 'FINISHED',
        statusConfirmedById: s.a.user.id,
        genderRank: 1,
        ageGroupRank: 1,
      },
    });
    expect((await s.verify().expect(409)).body.code).toBe(
      'FINISH_TIMING_REQUIRED',
    );
    const resolve = (action: string) =>
      s.http
        .put(s.operator + '/results/' + s.resultId + '/resolve-anomaly')
        .set('Authorization', s.auth)
        .send({ action, lyDo: 'Biên bản trọng tài' });
    await resolve('CONFIRM_DNF').expect(200);
    await s.verify().expect(200);
    await s
      .finalize(s.auth, { chotBatChap: true, lyDoChotBatChap: 'Có biên bản' })
      .expect(200);
    await s.publish().expect(200);
    const change = {
      action: 'UPDATE_COMPETITION_STATUS',
      maDangKy: s.reg,
      ttThiDauMoi: 'FINISHED',
    };
    expect((await s.correct(1, change).expect(409)).body.code).toBe(
      'FINISH_TIMING_REQUIRED',
    );
    expect(
      await s.prisma.leaderboardVersion.count({
        where: { distanceId: s.dist.id },
      }),
    ).toBe(1);
    expect(await s.result(s.reg)).toMatchObject({
      competitionStatus: 'DNF',
      genderRank: null,
    });
    const fixed = await s
      .correct(1, {
        action: 'SUPPLEMENT_STATION_TIME',
        maDangKy: s.reg,
        maTram: s.start.id,
        timestampMoi: new Date(s.gunTime + 12000).toISOString(),
      })
      .expect(201);
    const row = await s.prisma.leaderboardEntry.findFirstOrThrow({
      where: {
        leaderboardVersionId: fixed.body.maPhienBanMoi,
        registrationId: s.reg,
      },
      include: { athleteResult: true },
    });
    expect(row.athleteResult).toMatchObject({
      competitionStatus: 'FINISHED',
      gunTimeSeconds: 60,
      chipTimeSeconds: 48,
      ageGroupRank: 1,
    });
    expect(
      await s.prisma.athleteResult.findUniqueOrThrow({
        where: { id: s.resultId },
      }),
    ).toMatchObject({ competitionStatus: 'DNF' });
  }, 40000);
  it('reopens a confirmed finisher when the corrected gun moves the finish beyond COT', async () => {
    const s = await fixture();
    const confirm = () =>
      s.http
        .put(s.operator + '/results/' + s.resultId + '/resolve-anomaly')
        .set('Authorization', s.auth)
        .send({ action: 'CONFIRM_FINISHED', lyDo: 'Đối chiếu phiếu đích' });
    await confirm().expect(200);
    await s.verify().expect(200);
    await s.adjust(s.gunTime - 10000).expect(200);
    expect(await s.result(s.reg)).toMatchObject({
      competitionStatus: 'FINISHED',
      gunTimeSeconds: 70,
      chipTimeSeconds: 60,
      statusConfirmedById: s.a.user.id,
    });
    // FINISH is at +60s and the fixture COT is 7,200s. Exactly on COT is valid.
    await s.adjust(s.gunTime - 7140000).expect(200);
    expect(await s.result(s.reg)).toMatchObject({
      competitionStatus: 'FINISHED',
      gunTimeSeconds: 7200,
      chipTimeSeconds: 60,
    });
    await s.verify().expect(200);
    await s.adjust(s.gunTime - 7140001).expect(200);
    expect(await s.result(s.reg)).toMatchObject({
      competitionStatus: 'NEEDS_VERIFICATION',
      genderRank: null,
      ageGroupRank: null,
      statusConfirmedById: null,
    });
    const anomalies = await s.http
      .get(s.operator + '/distances/' + s.dist.id + '/anomalies')
      .set('Authorization', s.auth)
      .query({ flagType: 'COT_EXCEEDED' })
      .expect(200);
    expect(anomalies.body.items[0].maKQ_VDV).toBe(s.resultId);
    expect((await confirm().expect(409)).body.code).toBe(
      'FINISH_TIMING_REQUIRED',
    );
    expect((await s.verify().expect(409)).body.code).toBe(
      'UNRESOLVED_ANOMALIES_REMAIN',
    );
    expect(
      await s.prisma.leaderboardVersion.findUniqueOrThrow({
        where: { id: s.board },
      }),
    ).toMatchObject({ status: 'PROVISIONAL' });
  }, 40000);
  it('UC10 disputes: evidence ownership and expiry, supplement, draft acceptance and manual status retained', async () => {
    const s = await fixture(),
      outsider = await active('other@uc10.invalid'),
      foreign = 'Bearer ' + outsider.session.accessToken;
    const order = (
      await s.http
        .get(s.base + '/runner/registrations/' + s.reg)
        .set('Authorization', s.other)
        .expect(200)
    ).body;
    expect(order.ketQua[0].athleteResult.id).toBe(s.resultId);
    await s.create(foreign).expect(404);
    const id = (await s.create().expect(201)).body.maKhieuNai;
    await s.create().expect(409);
    await s.detail(id, foreign).expect(404);
    const list = await s.http
      .get(s.base + '/disputes')
      .set('Authorization', foreign)
      .expect(200);
    expect(list.body.total).toBe(0);
    const detail = (await s.detail(id).expect(200)).body,
      url = detail.tepMinhChungs[0].signedUrl;
    expect(Buffer.from((await s.http.get(url).expect(200)).body)).toEqual(
      Buffer.from('chung-cu'),
    );
    await s.http.get(url + 'x').expect(403);
    await s.decide(id, 'NEED_INFO').expect(200);
    const supplement = () =>
      s.http
        .post(s.dp + '/' + id + '/supplement')
        .set('Authorization', s.other)
        .field('moTaBoSung', 'Đã đối chiếu');
    await s.http
      .post(s.dp + '/' + id + '/supplement')
      .set('Authorization', s.other)
      .expect(400);
    await supplement().expect(200);
    expect((await s.detail(id).expect(200)).body.lichSu.length).toBe(3);
    await s.decide(id, 'NEED_INFO').expect(200);
    await s.http
      .post(s.dp + '/' + id + '/supplement')
      .set('Authorization', s.other)
      .attach('tepMinhChungs[]', Buffer.from('phieu doi chieu'), 'ghi-chu.log')
      .expect(200);
    expect((await s.detail(id).expect(200)).body.tepMinhChungs).toHaveLength(2);
    await s
      .decide(id, 'ACCEPTED', {
        action: 'UPDATE_COMPETITION_STATUS',
        maDangKy: s.reg,
        ttThiDauMoi: 'DSQ',
      })
      .expect(200);
    await s.http
      .post(s.operator + '/distances/' + s.dist.id + '/recalculate')
      .set('Authorization', s.auth)
      .expect(200);
    expect((await s.result(s.reg)).competitionStatus).toBe('DSQ');
    const another = (await s.create().expect(201)).body.maKhieuNai;
    await s.decide(another, 'NEED_INFO').expect(200);
    await s.prisma.complaintOrder.update({
      where: { id: another },
      data: { needInfoDeadline: new Date(Date.now() - 5000) },
    });
    expect((await s.detail(another).expect(200)).body.ttXuLy).toBe(
      'EXPIRED_CLOSED',
    );
  }, 40000);
  it('UC10 correction actions preserve FINAL snapshots across gun, classification, status and chip changes', async () => {
    const s = await fixture();
    await s.http
      .put(s.operator + '/results/' + s.resultId + '/resolve-anomaly')
      .set('Authorization', s.auth)
      .send({ action: 'CONFIRM_FINISHED', lyDo: 'Đối chiếu kết quả' })
      .expect(200);
    await s.verify().expect(200);
    await s.ready(s.start);
    await s.ready(s.finish);
    await s.finalize().expect(200);
    const readVersion = async (v: number) =>
      (
        await s.prisma.leaderboardEntry.findFirstOrThrow({
          where: {
            registrationId: s.reg,
            leaderboardVersion: { distanceId: s.dist.id, versionNumber: v },
          },
          include: { athleteResult: true },
        })
      ).athleteResult;
    const female = await s.prisma.ageGroup.create({
      data: {
        distanceId: s.dist.id,
        genderCategory: 'FEMALE',
        minAge: 12,
        maxAge: 125,
        label: 'Female 12+',
      },
    });
    await s
      .correct(1, {
        action: 'UPDATE_CLASSIFICATION',
        maDangKy: s.reg,
        gioiTinhPhanHangMoi: 'FEMALE',
        maNhomTuoiMoi: female.id,
      })
      .expect(201);
    expect((await readVersion(1)).genderCategorySnapshot).toBe('MALE');
    expect((await readVersion(2)).genderCategorySnapshot).toBe('FEMALE');
    const c = {
      action: 'UPDATE_GUN_START',
      maWave: s.wave.id,
      gunStartTimeMoi: new Date(s.gunTime - 1000).toISOString(),
    };
    const tooEarly = {
      ...c,
      gunStartTimeMoi: new Date(s.gunTime - 7140001).toISOString(),
    };
    const rejected = (await s.correct(2, tooEarly).expect(409)).body;
    expect(rejected.code).toBe('UNRESOLVED_ANOMALIES_REMAIN');
    const order = await s.prisma.registrationOrder.findUniqueOrThrow({
      where: { id: s.reg },
    });
    expect(rejected.message).toContain(order.bibNumber);
    expect(
      (
        await s.prisma.startWave.findUniqueOrThrow({ where: { id: s.wave.id } })
      ).gunStartTime?.getTime(),
    ).toBe(s.gunTime);
    expect(await readVersion(2)).toMatchObject({
      competitionStatus: 'FINISHED',
      gunTimeSeconds: 60,
    });
    const results = await Promise.all([s.correct(2, c), s.correct(2, c)]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      201, 409,
    ]);
    expect(await readVersion(3)).toMatchObject({
      gunTimeSeconds: 61,
      chipTimeSeconds: 60,
      statusConfirmedById: s.a.user.id,
      genderCategorySnapshot: 'FEMALE',
    });
    expect(await readVersion(2)).toMatchObject({
      gunTimeSeconds: 60,
      chipTimeSeconds: 60,
    });
    await s
      .correct(3, {
        action: 'UPDATE_COMPETITION_STATUS',
        maDangKy: s.reg,
        ttThiDauMoi: 'DSQ',
      })
      .expect(201);
    expect(await readVersion(4)).toMatchObject({
      competitionStatus: 'DSQ',
      genderRank: null,
      ageGroupRank: null,
    });
    const fresh = randomUUID();
    await s.prisma.rfidChip.create({ data: { chipId: fresh } });
    await s.prisma.checkpointScan.createMany({
      data: [
        {
          chipId: fresh,
          checkpointId: s.start.id,
          rawTimestamp: new Date(s.gunTime + 500),
          scanCode: randomUUID(),
        },
        {
          chipId: fresh,
          checkpointId: s.finish.id,
          rawTimestamp: new Date(s.gunTime + 49000),
          scanCode: randomUUID(),
        },
      ],
    });
    await s
      .correct(4, {
        action: 'SWAP_OR_REBIND_CHIP_BIB',
        maDangKyA: s.reg,
        maChipMoiA: fresh,
      })
      .expect(201);
    const logs = await s.http
      .get(s.operator + '/registrations/' + s.reg + '/read-logs')
      .set('Authorization', s.auth)
      .expect(200);
    expect(logs.body.auditLog).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: 'RESULT_CHIP_REBOUND',
          afterData: { maChip: fresh },
        }),
      ]),
    );
    expect(await readVersion(5)).toMatchObject({
      competitionStatus: 'FINISHED',
      gunTimeSeconds: 50,
      genderCategorySnapshot: 'FEMALE',
    });
    expect(
      (
        await s.prisma.raceDistance.findUniqueOrThrow({
          where: { id: s.dist.id },
        })
      ).firstPublishedAt,
    ).toBeNull();
  }, 40000);
  it('UC10 correction: sealed proposal, rollback, nested replay hash, immutable publication, PDF and notifications', async () => {
    const s = await fixture(),
      worker = env().app.get(ResultWorker);
    await s.verify().expect(200);
    await s.ready(s.start);
    await s.ready(s.finish);
    await s.finalize().expect(200);
    const dispute = (await s.create().expect(201)).body.maKhieuNai;
    const original = (await s.publish().expect(200)).body.firstPublishedAt;
    await s.http
      .put(s.base + '/organizer/races/' + s.race.id + '/certificate-template')
      .set('Authorization', s.auth)
      .field('layoutConfigJson', JSON.stringify(layout))
      .attach('backgroundImage', png, 'approved.png')
      .expect(200);
    const cert = await s.prisma.eCertificate.create({
      data: { athleteResultId: s.resultId, pdfFileUrl: 'db:old' },
    });
    const c = {
      action: 'UPDATE_STATION_TIME',
      maDangKy: s.reg,
      maTram: s.finish.id,
      timestampMoi: new Date(s.gunTime + 65000).toISOString(),
    };
    expect(
      (await s.decide(dispute, 'ACCEPTED', c).expect(200)).body.ttXuLy,
    ).toBe('PENDING_CORRECTION');
    await s
      .correct(1, { ...c, maTram: 'foreign' }, randomUUID(), dispute)
      .expect(409);
    await s.correct(1, { ...c, maTram: 'foreign' }).expect(404);
    expect(
      await s.prisma.leaderboardVersion.count({
        where: { distanceId: s.dist.id },
      }),
    ).toBe(1);
    const key = randomUUID(),
      res = (await s.correct(1, c, key, dispute).expect(201)).body;
    expect(res).toMatchObject({
      newVersion: 2,
      ttBang: 'PUBLISHED',
      firstPublishedAt: original,
      affectedRunnersCount: 1,
      certificateJobCount: 1,
    });
    expect((await s.correct(1, c, key, dispute).expect(201)).body).toEqual(res);
    expect(
      (
        await s
          .correct(
            1,
            { ...c, timestampMoi: new Date(s.gunTime + 65500).toISOString() },
            key,
            dispute,
          )
          .expect(409)
      ).body.code,
    ).toBe('IDEMPOTENCY_KEY_CONFLICT');
    expect((await s.correct(1, c).expect(409)).body.code).toBe(
      'RESULT_BOARD_VERSION_CONFLICT',
    );
    expect((await s.detail(dispute).expect(200)).body.ttXuLy).toBe('ACCEPTED');
    expect(
      (
        await s.prisma.athleteResult.findUniqueOrThrow({
          where: { id: s.resultId },
        })
      ).gunTimeSeconds,
    ).toBe(60);
    const next = await s.prisma.leaderboardEntry.findFirstOrThrow({
      where: { leaderboardVersionId: res.maPhienBanMoi },
      include: { athleteResult: true },
    });
    expect(next.athleteResult.gunTimeSeconds).toBe(65);
    for (let i = 0; i < 10; i++) await worker.runOnce();
    const pdf = await s.prisma.eCertificate.findUniqueOrThrow({
      where: { athleteResultId: next.athleteResultId },
    });
    expect(Buffer.from(pdf.pdfContent!).subarray(0, 5).toString()).toBe(
      '%PDF-',
    );
    expect(
      (
        await s.prisma.eCertificate.findUniqueOrThrow({
          where: { id: cert.id },
        })
      ).replacedByCertificateId,
    ).toBe(pdf.id);
    expect(
      await s.prisma.raceNotification.count({
        where: {
          userId: s.b.user.id,
          eventKey: { startsWith: 'RESULT_CORRECTED:' },
        },
      }),
    ).toBe(1);
    const clock = vi
      .spyOn(Date, 'now')
      .mockReturnValue(Date.parse(original) + 51 * 3600000);
    try {
      // Moving PGlite's clock forward 51 hours also expires the 15-minute
      // access token. The seven-day session can still issue a fresh one.
      const renewed = await s.http
        .post(s.base + '/auth/refresh')
        .send({ refreshToken: s.b.session.refreshToken })
        .expect(200);
      const late = await s
        .create('Bearer ' + renewed.body.accessToken)
        .expect(422);
      expect(late.body.code).toBe('DISPUTE_WINDOW_EXPIRED');
    } finally {
      clock.mockRestore();
    }
  }, 40000);
}
