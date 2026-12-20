import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { MailService } from '../src/mail/mail.service.js';
import { MailWorker } from '../src/mail/mail.worker.js';
type Active = (
  email: string,
) => Promise<{ user: { id: string }; session: { accessToken: string } }>;
export function configurationScenarios(
  env: () => { app: NestExpressApplication; prisma: PrismaClient },
  active: Active,
) {
  async function setup() {
    const { app, prisma } = env(),
      owner = await active('btc@uc04.invalid'),
      token = 'Bearer ' + owner.session.accessToken;
    await prisma.organizer.create({ data: { id: owner.user.id } });
    const http = request(app.getHttpServer()),
      base = '/api/v1/organizer',
      race = (
        await http
          .post(base + '/races')
          .set('Authorization', token)
          .send({
            tenGiai: 'UC04',
            moTa: 'Giải 5k',
            dieuLeUrl: 'https://example.org/rules',
            phienBanDieuLe: '1',
            diaDiem: 'Huế',
            thoiGianToChuc: '2099-04-15T00:00:00Z',
            hanMoDangKy: '2099-02-01T00:00:00Z',
            hanDongDangKy: '2099-04-01T00:00:00Z',
            donViToChuc: 'BTC',
            quyMoDuKien: 100,
            thongTinLienHe: 'BTC',
            dongYDieuKhoan: true,
          })
          .expect(201)
      ).body.maGiai as string;
    return {
      http,
      base,
      race,
      token,
      prisma,
      app,
      root: base + '/races/' + race,
    };
  }
  const distance = {
    tenCuLy: '5K',
    chieuDaiKm: 5,
    lePhi: 100000,
    sucChua: 100,
    tuoiToiThieu: 16,
    tienToBib: 'A',
  };
  const station = (order: number, type: string, km: number) => ({
    tenTram: type,
    thuTuTram: order,
    loaiTram: type,
    khoangCachCongDonKm: km,
    gioiHanCotPhut: 60,
    viDo: 10,
    kinhDo: 106,
    debounceWindowSeconds: 10,
  });
  it('P2+33: canceled races allow revocation but forbid changing permissions', async () => {
    const { http, root, token, prisma, race } = await setup();
    const list = root + '/personnel';
    const { maNhanSu } = (
      await http
        .post(list + '/ptcm')
        .set('Authorization', token)
        .send({
          email: 'review@uc04.invalid',
          quyenChuyenMon: ['VIEW_PROVISIONAL'],
        })
        .expect(201)
    ).body;
    await prisma.race.update({
      where: { id: race },
      data: { status: 'CANCELED' },
    });
    const url = list + '/' + maNhanSu;
    await http
      .put(url)
      .set('Authorization', token)
      .send({ quyenChuyenMon: ['VIEW_STATS'] })
      .expect(409);
    await http.delete(url).set('Authorization', token).expect(200);
    expect(
      (
        await http
          .get(list + '?status=REVOKED')
          .set('Authorization', token)
          .expect(200)
      ).body.items,
    ).toHaveLength(1);
  }, 30000);
  it('P2+22: approval still locks name and length without a legacy dossier', async () => {
    const { http, base, root, token, prisma, race } = await setup();
    const id = (
      await http
        .post(root + '/distances')
        .set('Authorization', token)
        .send(distance)
        .expect(201)
    ).body.maCuLy;
    await prisma.race.update({
      where: { id: race },
      data: { status: 'APPROVED' },
    });
    await http
      .put(base + '/distances/' + id)
      .set('Authorization', token)
      .send({ ...distance, tenCuLy: 'Renamed' })
      .expect(409);
  }, 30000);
  it('22–32: course limits, complete route, atomic edits, foreign owner, dossier and lock', async () => {
    const { http, base, root, token, prisma, race } = await setup();
    const add = () =>
      http
        .post(root + '/distances')
        .set('Authorization', token)
        .send(distance);
    const id = (await add().expect(201)).body.maCuLy,
      dist = base + '/distances/' + id;
    await add().expect(409);
    const outsider = await active('other@uc04.invalid');
    await http
      .put(dist)
      .set('Authorization', 'Bearer ' + outsider.session.accessToken)
      .send(distance)
      .expect(404);
    await http
      .put(dist)
      .set('Authorization', token)
      .send({ ...distance, lePhi: 120000 })
      .expect(200);
    const ages = (rows: unknown[]) =>
      http
        .put(dist + '/age-groups')
        .set('Authorization', token)
        .send({ ageGroups: rows });
    const first = {
        tenNhom: '16–29',
        gioiTinhPhanHang: 'MALE',
        tuoiMin: 16,
        tuoiMax: 29,
      },
      second = { ...first, tenNhom: '30+', tuoiMin: 30, tuoiMax: 99 };
    expect(
      (await ages([first, { ...second, tuoiMin: 31 }]).expect(400)).body.code,
    ).toBe('AGE_GROUP_OVERLAP_OR_GAP');
    const groups = (await ages([first, second]).expect(200)).body.ageGroups;
    await ages([
      { ...groups[0], tuoiMax: 30 },
      { ...groups[1], tuoiMin: 31 },
    ]).expect(200);
    await http
      .delete(base + '/age-groups/' + groups[0].maNhomTuoi)
      .set('Authorization', token)
      .expect(400);
    await http
      .delete(base + '/age-groups/' + groups[1].maNhomTuoi)
      .set('Authorization', token)
      .expect(200);
    const file = Buffer.from(
      '<gpx version="1.1"><trk><trkseg><trkpt lat="10" lon="106"/><trkpt lat="11" lon="107"/></trkseg></trk></gpx>',
    );
    const points = [
      station(1, 'START', 0),
      station(2, 'CP', 2),
      station(3, 'FINISH', 5),
    ];
    const save = (p: unknown[], f = file) =>
      http
        .put(dist + '/route-checkpoints')
        .set('Authorization', token)
        .field('checkpoints', JSON.stringify(p))
        .attach('tepGPX', f, 'route.gpx');
    await save(points, Buffer.from('text')).expect(400);
    await save([points[0], { ...points[2], khoangCachCongDonKm: 4 }]).expect(
      400,
    );
    const cp = (await save(points).expect(200)).body.checkpoints;
    await http
      .put(base + '/checkpoints/' + cp[1].maTram)
      .set('Authorization', token)
      .send({ ...points[1], khoangCachCongDonKm: 3 })
      .expect(200);
    await http
      .delete(base + '/checkpoints/' + cp[0].maTram)
      .set('Authorization', token)
      .expect(409);
    await http
      .delete(base + '/checkpoints/' + cp[1].maTram)
      .set('Authorization', token)
      .expect(200);
    const wave = { tenWave: 'A', gioDuKien: '2099-04-15T00:00:00Z' },
      waves = dist + '/waves';
    const w = (
      await http.post(waves).set('Authorization', token).send(wave).expect(201)
    ).body;
    expect(w.trangThaiWave).toBe('WAITING');
    await http.post(waves).set('Authorization', token).send(wave).expect(409);
    await http
      .put(base + '/waves/' + w.maWave)
      .set('Authorization', token)
      .send({ ...wave, tenWave: 'B' })
      .expect(200);
    await http
      .post(root + '/dossier/pending-word')
      .set('Authorization', token)
      .expect(200);
    await prisma.race.update({
      where: { id: race },
      data: { status: 'IN_PROGRESS' },
    });
    expect(
      (await http.delete(dist).set('Authorization', token).expect(409)).body
        .code,
    ).toBe('RACE_CONFIG_LOCKED');
    await prisma.race.update({
      where: { id: race },
      data: { status: 'DRAFT' },
    });
    await http
      .delete(base + '/waves/' + w.maWave)
      .set('Authorization', token)
      .expect(200);
    await http.delete(dist).set('Authorization', token).expect(200);
  }, 30000);
  it('protects occupied capacity, immutable fee snapshots, assigned waves and runner conflict at invitation', async () => {
    const { http, base, root, token, prisma, race } = await setup();
    const d = await prisma.raceDistance.create({
      data: {
        raceId: race,
        name: '5K',
        distanceKm: 5,
        entryFee: 100000,
        minAge: 16,
      },
    });
    const group = await prisma.ageGroup.create({
      data: {
        distanceId: d.id,
        label: '16+',
        minAge: 16,
        maxAge: 99,
        genderCategory: 'MALE',
      },
    });
    const wave = await prisma.startWave.create({ data: { distanceId: d.id } });
    for (const email of ['a@uc04.invalid', 'b@uc04.invalid']) {
      const { user } = await active(email);
      await prisma.registrationOrder.create({
        data: {
          raceId: race,
          waveId: wave.id,
          amountDue: 100000,
          snapshotCapturedAt: new Date(),
          ageOnRaceDaySnapshot: 30,
          genderCategorySnapshot: 'MALE',
          ageGroupIdSnapshot: group.id,
          ageGroupLabelSnapshot: '16+',
          ageGroupMinSnapshot: 16,
          ageGroupMaxSnapshot: 99,
          paymentExpiresAt: new Date(Date.now() + 600000),
          registrationEntry: {
            create: { runnerId: user.id, distanceId: d.id },
          },
        },
      });
    }
    const url = base + '/distances/' + d.id;
    await http
      .put(url)
      .set('Authorization', token)
      .send({ ...distance, sucChua: 1 })
      .expect(409);
    await http
      .put(url)
      .set('Authorization', token)
      .send({ ...distance, lePhi: 125000 })
      .expect(200);
    expect(
      (
        await prisma.registrationOrder.findMany({ where: { raceId: race } })
      ).map((o) => o.amountDue?.toNumber()),
    ).toEqual([100000, 100000]);
    expect(
      (
        await http
          .post(root + '/personnel/ptcm')
          .set('Authorization', token)
          .send({ email: 'a@uc04.invalid', quyenChuyenMon: ['VIEW_STATS'] })
          .expect(409)
      ).body.code,
    ).toBe('CONFLICT_OF_INTEREST_PTCM');
    await http.delete(url).set('Authorization', token).expect(409);
    await http
      .delete(base + '/waves/' + wave.id)
      .set('Authorization', token)
      .expect(409);
  }, 30000);
  it('33–37: invitation mail and API-11 acceptance, live permission checks, staff station scope and revoke', async () => {
    const { http, root, token, prisma, app } = await setup(),
      list = root + '/personnel',
      email = 'ptcm@uc04.invalid';
    const invite = (body: object) =>
      http
        .post(list + '/ptcm')
        .set('Authorization', token)
        .send(body);
    const req = { email, quyenChuyenMon: ['VIEW_PROVISIONAL'] };
    const i = (await invite(req).expect(201)).body.maNhanSu;
    await invite(req).expect(409);
    expect(
      (
        await http
          .get(list + '?chucDanh=PTCM&status=INVITED')
          .set('Authorization', token)
          .expect(200)
      ).body.items[0].maNhanSu,
    ).toBe(i);
    const mail = app.get(MailService),
      job = await prisma.outboxJob.findUniqueOrThrow({
        where: { deduplicationKey: 'invite:' + i },
      });
    const raw = mail.decrypt(job.payload).token;
    expect(JSON.stringify(job.payload)).not.toContain(raw);
    await prisma.outboxJob.updateMany({
      where: { deduplicationKey: { startsWith: 'auth-mail:' } },
      data: { status: 'CANCELED' },
    });
    const send = vi.spyOn(mail, 'deliver').mockResolvedValue(undefined);
    await app.get(MailWorker).runOnce();
    expect(send).toHaveBeenCalledWith(
      job.id,
      email,
      expect.any(String),
      expect.any(String),
      expect.stringContaining(raw),
    );
    const staff = await active(email),
      bearer = 'Bearer ' + staff.session.accessToken;
    await http
      .post('/api/v1/auth/accept-invitation')
      .set('Authorization', bearer)
      .send({ invitationToken: raw })
      .expect(200);
    await http.get(root).set('Authorization', bearer).expect(200);
    const url = list + '/' + staff.user.id;
    await http
      .put(url)
      .set('Authorization', token)
      .send({ quyenChuyenMon: ['VIEW_STATS'] })
      .expect(200);
    await http.get(root).set('Authorization', bearer).expect(404);
    await http.delete(url).set('Authorization', token).expect(200);
    expect(
      (
        await http
          .get(list + '?status=REVOKED')
          .set('Authorization', token)
          .expect(200)
      ).body.items,
    ).toHaveLength(1);
    const inviteStaff = (body: object) =>
      http
        .post(list + '/staff')
        .set('Authorization', token)
        .send(body);
    const field = {
      email: 'field@uc04.invalid',
      loaiNhiemVu: 'CHECKPOINT_STATION',
      assignedCheckpointIds: ['foreign'],
    };
    await inviteStaff(field).expect(400);
    const kit = (
      await inviteStaff({
        ...field,
        loaiNhiemVu: 'KIT_COUNTER',
        assignedCheckpointIds: [],
      }).expect(201)
    ).body.maNhanSu;
    await http
      .put(list + '/' + kit)
      .set('Authorization', token)
      .send({ khuVucTruc: 'Quầy A' })
      .expect(200);
    await http
      .delete(list + '/' + kit)
      .set('Authorization', token)
      .expect(200);
    expect(
      (await prisma.staffInvitation.findUniqueOrThrow({ where: { id: kit } }))
        .status,
    ).toBe('REVOKED');
  }, 30000);
}
