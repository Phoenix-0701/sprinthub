import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { provisionStationKey } from '../station-credential.mjs';

export async function seedDemoRace(prisma, passwords, baseUrl) {
  async function post(path, data, token) {
    const response = await fetch(baseUrl + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': randomUUID(),
        ...(token ? { Authorization: token } : {}),
      },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(15000),
    });
    const body = await response.json();
    if (!response.ok)
      throw new Error(
        path + ' HTTP ' + response.status + ' ' + (body.code ?? ''),
      );
    return body;
  }
  const password = randomBytes(20).toString('hex') + 'Aa!';
  const passwordHash = await passwords.hash(password);
  const people = [];
  for (const [index, name] of [
    'Ban tổ chức',
    'Vận động viên A',
    'Vận động viên B',
  ].entries()) {
    const email = 'demo-' + index + '@sprinthub.invalid';
    const user = await prisma.user.create({
      data: {
        email,
        fullName: name,
        phone: '0901234567',
        dateOfBirth: new Date('1998-08-20'),
        gender: 'MALE',
        passwordHash,
        passwordChangedAt: new Date(),
        emailVerifiedAt: new Date(),
        accountStatus: 'ACTIVE',
        ...(index === 0
          ? { organizer: { create: {} } }
          : { runner: { create: {} } }),
      },
    });
    const login = await post('/auth/login', { email, password });
    people.push({ id: user.id, token: 'Bearer ' + login.accessToken });
  }
  const [btc, ...athletes] = people;
  const now = Date.now();
  const race = await prisma.race.create({
    data: {
      organizerId: btc.id,
      name: 'SprintHub Demo 5K',
      status: 'APPROVED',
      rulesVersion: '1',
      registrationOpensAt: new Date(now - 86400000),
      registrationDeadline: new Date(now + 86400000),
      eventDate: new Date(now + 2 * 86400000),
    },
  });
  const distance = await prisma.raceDistance.create({
    data: {
      raceId: race.id,
      name: '5K',
      distanceKm: 5,
      entryFee: 0,
      capacity: 10,
      minAge: 18,
      ageGroups: {
        create: {
          label: '18–39',
          genderCategory: 'MALE',
          minAge: 18,
          maxAge: 39,
        },
      },
    },
  });
  const wave = await prisma.startWave.create({
    data: { distanceId: distance.id },
  });
  const devices = [];
  for (const [i, name] of ['START', 'CP1', 'FINISH'].entries()) {
    const point = await prisma.checkpoint.create({
      data: {
        distanceId: distance.id,
        name,
        checkpointType: name === 'CP1' ? 'CP' : name,
        isMandatory: true,
        sequenceOrder: i,
        cumulativeDistanceKm: i * 2.5,
        cutoffDurationSeconds: 7200,
      },
    });
    const box = 'D-' + (7001 + i);
    devices.push({
      box,
      checkpoint: point.id,
      key: await provisionStationKey(prisma, point.id, { bridge: box }),
    });
  }
  const runners = [];
  for (const [i, who] of athletes.entries()) {
    const { maDangKy: registration } = await post(
      '/registrations',
      {
        coAo: 'M',
        dongYDieuLe: true,
        phienBanDieuLe: '1',
        maCuLy: distance.id,
      },
      who.token,
    );
    await post(
      '/organizer/registrations/' + registration + '/approve',
      { maWave: wave.id },
      btc.token,
    );
    const chip = 'T10-' + (i + 1);
    await post(
      '/staff/race-kit/bind-chip',
      { maDangKy: registration, maChip: chip },
      btc.token,
    );
    const order = await prisma.registrationOrder.findUniqueOrThrow({
      where: { id: registration },
    });
    assert.ok(
      order.bibNumber &&
        order.waveId === wave.id &&
        order.paymentStatus === 'PAID' &&
        order.approvalStatus === 'APPROVED',
      'Đơn chưa sẵn sàng xuất phát.',
    );
    runners.push({ registration, bib: order.bibNumber, chip });
  }
  return {
    target: { baseUrl, raceId: race.id, devices },
    runners,
    token: btc.token,
    distance: distance.id,
    wave: wave.id,
  };
}
