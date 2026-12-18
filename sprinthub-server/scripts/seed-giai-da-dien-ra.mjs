// Seed các giải chạy đã diễn ra (trạng thái COMPLETED) với đầy đủ dữ liệu:
// cự ly, nhóm tuổi, wave, trạm, VĐV, đơn đã thanh toán, BIB, chip, lượt đọc
// RFID, kết quả đã công bố. Tên giải, ngày, địa điểm, cự ly lấy theo các giải
// có thật ở Việt Nam (2025-2026). VĐV là dữ liệu mô phỏng (tên ngẫu nhiên),
// thời gian về nhất bám theo thành tích vô địch đã đưa tin.
//
// Chạy:  node scripts/seed-giai-da-dien-ra.mjs [--btc email] [--vdv email] [--mat-khau-btc mk]
//   --btc            gắn các giải vào tài khoản BTC có sẵn (để xem trang quản lý)
//   --vdv            cho một tài khoản VĐV có sẵn tham gia các giải (xem "Cửa tôi")
//   --mat-khau-btc   nếu không có --btc: đặt mật khẩu cho tài khoản BTC demo
// Chạy lại an toàn: giải nào đã có (theo tên) thì bỏ qua.
import { parseArgs } from 'node:util';
import { randomBytes, randomUUID, scrypt } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const { values: opt } = parseArgs({
  options: {
    btc: { type: 'string' },
    vdv: { type: 'string' },
    'mat-khau-btc': { type: 'string' },
  },
});
const db = new PrismaClient();

// ---------- số ngẫu nhiên tái lập được ----------
let seed = 20261218;
const rand = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (a) => a[Math.floor(rand() * a.length)];
const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
const normal = () => {
  const u = 1 - rand(),
    v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

// ---------- dữ liệu giải (nguồn: báo chí đưa tin sau giải) ----------
// win: thành tích về nhất [nam, nữ] tính bằng giây.
const hms = (s) => s.split(':').reduce((a, b) => a * 60 + Number(b), 0);
const RACES = [
  {
    name: 'VnExpress Marathon Huế 2025',
    date: '2025-04-06',
    location: 'Đường Lê Duẩn (Phu Văn Lâu), TP. Huế',
    unit: 'Báo VnExpress',
    expected: 12000,
    geo: [16.4698, 107.5786],
    about:
      'Giải chạy trên cung đường di sản cố đô: Đại Nội, cầu Trường Tiền, sông Hương. Ba ngày sự kiện 4-6/4/2025, khoảng 12.000 VĐV.',
    distances: [
      { name: '42K', km: 42.195, fee: 1350000, n: 70, start: '03:00', cut: 7, win: ['2:31:20', '2:58:40'] },
      { name: '21K', km: 21.0975, fee: 1050000, n: 100, start: '04:00', cut: 3.5, win: ['1:12:50', '1:23:30'] },
      { name: '10K', km: 10, fee: 750000, n: 110, start: '06:00', cut: 2, win: ['0:33:40', '0:39:20'] },
      { name: '5K', km: 5, fee: 450000, n: 80, start: '06:30', cut: 1, win: ['0:16:40', '0:19:30'] },
    ],
  },
  {
    name: 'Vietcombank Mekong Delta Marathon 2025',
    date: '2025-07-06',
    location: 'Phường Vị Tân, TP. Cần Thơ (Vị Thanh, Hậu Giang cũ)',
    unit: 'Vietcombank và Báo Tiền Phong',
    expected: 5000,
    geo: [9.7845, 105.4701],
    about:
      'Giải chạy miền Tây qua phường Vị Thanh, Vị Tân và xã Hỏa Lựu, quy mô khoảng 5.000 VĐV.',
    distances: [
      { name: '42K', km: 42.195, fee: 1200000, n: 50, start: '03:30', cut: 7, win: ['2:32:45', '2:59:25'] },
      { name: '21K', km: 21.0975, fee: 900000, n: 80, start: '04:30', cut: 3.5, win: ['1:14:56', '1:25:59'] },
      { name: '10K', km: 10, fee: 650000, n: 90, start: '05:30', cut: 2, win: ['0:34:22', '0:42:37'] },
      { name: '5K', km: 5, fee: 400000, n: 70, start: '06:00', cut: 1, win: ['0:16:31', '0:19:39'] },
    ],
  },
  {
    name: 'Giải Marathon Quốc tế Di sản Hạ Long 2025',
    date: '2025-11-23',
    location: 'Trung tâm Quy hoạch, Hội chợ và Triển lãm tỉnh, đường Trần Quốc Nghiễn, Hạ Long, Quảng Ninh',
    unit: 'UBND tỉnh Quảng Ninh',
    expected: 14000,
    geo: [20.9509, 107.0806],
    about:
      'Đường chạy ven vịnh Hạ Long, khoảng 14.000 VĐV, trong đó hơn 3.000 VĐV quốc tế từ hơn 60 quốc gia.',
    distances: [
      { name: '42K', km: 42.195, fee: 1500000, n: 80, start: '03:30', cut: 7, win: ['2:13:57', '2:43:26'] },
      { name: '21K', km: 21.0975, fee: 1100000, n: 110, start: '04:30', cut: 3.5, win: ['1:11:23', '1:19:53'] },
      { name: '10K', km: 10, fee: 800000, n: 110, start: '05:30', cut: 2, win: ['0:34:13', '0:40:48'] },
      { name: '5K', km: 5, fee: 500000, n: 80, start: '06:15', cut: 1, win: ['0:16:27', '0:19:24'] },
    ],
  },
  {
    name: 'Giải Marathon Quốc tế TP.HCM Techcombank 2025',
    date: '2025-12-07',
    location: 'Trung tâm TP. Hồ Chí Minh (qua Dinh Độc Lập, Nhà thờ Đức Bà, cầu Ba Son)',
    unit: 'Techcombank và Sở Văn hóa Thể thao TP.HCM',
    expected: 23000,
    geo: [10.7769, 106.7009],
    about:
      'Mùa thứ 8 của giải, hơn 23.000 VĐV đến từ 81 quốc gia và vùng lãnh thổ, đường chạy qua 17 công trình biểu tượng của thành phố.',
    distances: [
      { name: '42K', km: 42.195, fee: 1800000, n: 90, start: '03:30', cut: 7, win: ['2:23:13', '2:48:10'] },
      { name: '21K', km: 21.0975, fee: 1300000, n: 120, start: '04:30', cut: 3.5, win: ['1:10:40', '1:21:10'] },
      { name: '10K', km: 10, fee: 900000, n: 120, start: '05:30', cut: 2, win: ['0:32:50', '0:38:40'] },
      { name: '5K', km: 5, fee: 550000, n: 90, start: '06:15', cut: 1, win: ['0:16:10', '0:19:00'] },
    ],
  },
  {
    name: 'Giải Marathon Quốc tế Đà Nẵng 2026',
    date: '2026-03-22',
    location: 'Đường biển Võ Nguyên Giáp, TP. Đà Nẵng',
    unit: 'UBND TP. Đà Nẵng',
    expected: 9000,
    geo: [16.0611, 108.2471],
    about:
      'Cung đường ven biển được xem là một trong những đường chạy đẹp nhất châu Á, gần 9.000 VĐV, trong đó 3.200 VĐV quốc tế.',
    distances: [
      { name: '42K', km: 42.195, fee: 1600000, n: 80, start: '04:00', cut: 7, win: ['2:30:43', '3:01:20'] },
      { name: '21K', km: 21.0975, fee: 1200000, n: 110, start: '04:45', cut: 3.5, win: ['1:12:10', '1:22:56'] },
      { name: '5K', km: 5, fee: 500000, n: 90, start: '06:00', cut: 1, win: ['0:16:50', '0:19:50'] },
    ],
  },
  {
    name: 'Giải Marathon Quốc tế Hà Nội Techcombank 2026',
    date: '2026-10-04',
    location: 'Quanh hồ Hoàn Kiếm, Hà Nội (qua Cột cờ Hà Nội, Lăng Bác, cầu Long Biên)',
    unit: 'Techcombank và Sở Văn hóa Thể thao Hà Nội',
    expected: 15000,
    geo: [21.0287, 105.8524],
    about:
      'Mùa thứ 5 của giải, gần 15.000 VĐV đến từ 57 quốc gia và vùng lãnh thổ, chạy qua các di tích trung tâm Thủ đô.',
    distances: [
      { name: '42K', km: 42.195, fee: 1800000, n: 90, start: '03:30', cut: 7, win: ['2:29:59', '2:50:41'] },
      { name: '21K', km: 21.0975, fee: 1300000, n: 120, start: '04:30', cut: 3.5, win: ['1:11:30', '1:20:50'] },
      { name: '10K', km: 10, fee: 900000, n: 120, start: '05:30', cut: 2, win: ['0:33:10', '0:39:00'] },
      { name: '5K', km: 5, fee: 550000, n: 90, start: '06:15', cut: 1, win: ['0:16:20', '0:19:10'] },
    ],
  },
];

// ---------- tên VĐV mô phỏng ----------
const HO = ['Nguyễn', 'Nguyễn', 'Nguyễn', 'Trần', 'Trần', 'Lê', 'Lê', 'Phạm', 'Hoàng', 'Huỳnh', 'Phan', 'Vũ', 'Võ', 'Đặng', 'Bùi', 'Đỗ', 'Hồ', 'Ngô', 'Dương', 'Lý', 'Đinh', 'Trương', 'Mai', 'Tô', 'Lâm'];
const DEM_NAM = ['Văn', 'Đức', 'Minh', 'Quốc', 'Hoàng', 'Thanh', 'Hữu', 'Công', 'Gia', 'Anh', 'Tuấn', 'Ngọc'];
const DEM_NU = ['Thị', 'Ngọc', 'Thu', 'Thanh', 'Minh', 'Phương', 'Hồng', 'Kim', 'Bảo', 'Mỹ', 'Khánh', 'Hà'];
const TEN_NAM = ['Anh', 'Bảo', 'Cường', 'Dũng', 'Đạt', 'Hải', 'Hiếu', 'Hùng', 'Huy', 'Khang', 'Khoa', 'Kiên', 'Long', 'Lộc', 'Minh', 'Nam', 'Nghĩa', 'Phong', 'Phúc', 'Quân', 'Quang', 'Sơn', 'Tài', 'Thắng', 'Thành', 'Thịnh', 'Toàn', 'Trung', 'Tuấn', 'Việt', 'Vinh', 'Vũ'];
const TEN_NU = ['An', 'Anh', 'Châu', 'Chi', 'Dung', 'Giang', 'Hà', 'Hạnh', 'Hằng', 'Hiền', 'Hoa', 'Hương', 'Lan', 'Linh', 'Loan', 'Mai', 'My', 'Nga', 'Ngân', 'Nhung', 'Oanh', 'Phương', 'Quỳnh', 'Thảo', 'Trang', 'Trâm', 'Uyên', 'Vân', 'Vy', 'Yến'];
const QUOC_TE = [
  ['Nhật Bản', ['Haruto', 'Ren', 'Sota', 'Yuki', 'Kenta'], ['Yui', 'Aoi', 'Mei', 'Hina'], ['Sato', 'Suzuki', 'Takahashi', 'Tanaka', 'Ito']],
  ['Hàn Quốc', ['Minjun', 'Seojun', 'Jiho', 'Doyun'], ['Seoyeon', 'Jiwoo', 'Haeun', 'Minseo'], ['Kim', 'Lee', 'Park', 'Choi']],
  ['Kenya', ['Brian', 'Kevin', 'Dennis', 'Victor'], ['Faith', 'Mercy', 'Joyce', 'Gladys'], ['Kiptoo', 'Chebet', 'Kiprono', 'Wanjiru']],
  ['Úc', ['Jack', 'Oliver', 'Liam', 'Noah'], ['Olivia', 'Charlotte', 'Amelia', 'Isla'], ['Smith', 'Jones', 'Brown', 'Wilson']],
  ['Pháp', ['Louis', 'Hugo', 'Lucas', 'Arthur'], ['Emma', 'Léa', 'Chloé', 'Manon'], ['Martin', 'Bernard', 'Dubois', 'Moreau']],
  ['Singapore', ['Wei Jie', 'Jun Hao', 'Ethan'], ['Hui Min', 'Xin Yi', 'Chloe'], ['Tan', 'Lim', 'Ng', 'Goh']],
];
const CLB = ['CLB Chạy bộ Hồ Tây', 'Sông Hàn Runners', 'Sài Gòn Chạy Sáng', 'Cố Đô Runners', 'Hạ Long Bay Runners', 'Cần Thơ Running Club', 'CLB Chạy bộ Văn phòng Q.7', 'Runners Thủ Đức', 'Long Biên Runners', 'Biên Hòa Chạy Đêm'];
const AO = ['XS', 'S', 'M', 'M', 'L', 'L', 'XL', 'XXL'];
const GROUPS = [
  ['18-29', 18, 29],
  ['30-39', 30, 39],
  ['40-49', 40, 49],
  ['50-59', 50, 59],
  ['60+', 60, 99],
];

const vn = (date, time) => new Date(`${date}T${time}:00+07:00`);
const addDays = (d, n) => new Date(+d + n * 86400000);
const ageOn = (dob, day) => {
  let a = day.getUTCFullYear() - dob.getUTCFullYear();
  const m = day.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && day.getUTCDate() < dob.getUTCDate())) a--;
  return a;
};

async function hashPassword(pw) {
  const salt = randomBytes(16);
  const key = await new Promise((ok, no) =>
    scrypt(pw, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? no(e) : ok(k))),
  );
  return `scrypt$32768$8$3$${salt.toString('hex')}$${key.toString('hex')}`;
}

// ---------- tài khoản BTC ----------
async function organizer() {
  if (opt.btc) {
    const u = await db.user.findUnique({ where: { email: opt.btc.toLowerCase() }, include: { organizer: true } });
    if (!u?.organizer) throw new Error('Không tìm thấy tài khoản BTC ' + opt.btc);
    return u.id;
  }
  const email = 'btc.demo@sprinthub.local';
  const passwordHash = opt['mat-khau-btc'] ? await hashPassword(opt['mat-khau-btc']) : null;
  const u = await db.user.upsert({
    where: { email },
    update: passwordHash ? { passwordHash, passwordChangedAt: new Date() } : {},
    create: {
      email,
      fullName: 'Ban tổ chức (dữ liệu mẫu)',
      accountStatus: 'ACTIVE',
      emailVerifiedAt: new Date(),
      passwordHash,
    },
  });
  await db.organizer.upsert({ where: { id: u.id }, update: {}, create: { id: u.id } });
  return u.id;
}

// ---------- kho VĐV mô phỏng (dùng chung cho các giải) ----------
async function runnerPool(size) {
  const people = [];
  for (let i = 1; i <= size; i++) {
    const male = rand() < 0.62;
    const intl = rand() < 0.12;
    let fullName, nationality;
    if (intl) {
      const [country, m, f, last] = pick(QUOC_TE);
      fullName = `${pick(male ? m : f)} ${pick(last)}`;
      nationality = country;
    } else {
      fullName = `${pick(HO)} ${pick(male ? DEM_NAM : DEM_NU)} ${pick(male ? TEN_NAM : TEN_NU)}`;
      nationality = 'Việt Nam';
    }
    const age = Math.min(72, Math.max(18, Math.round(34 + normal() * 9)));
    const dob = new Date(Date.UTC(2024 - age, int(0, 11), int(1, 28)));
    // talent: hệ số thành tích, nhỏ = nhanh. Dùng chung cho mọi giải để
    // cùng một người có thành tích nhất quán giữa các giải.
    const talent = Math.exp(normal() * 0.32);
    people.push({
      email: `vdv.mau.${String(i).padStart(4, '0')}@sprinthub.local`,
      fullName,
      gender: male ? 'MALE' : 'FEMALE',
      dob,
      nationality,
      club: rand() < 0.45 ? pick(CLB) : null,
      phone: '09' + String(int(10000000, 99999999)),
      talent,
    });
  }
  const existing = new Map(
    (await db.user.findMany({ where: { email: { in: people.map((p) => p.email) } }, select: { id: true, email: true } })).map((u) => [u.email, u.id]),
  );
  const fresh = people.filter((p) => !existing.has(p.email));
  if (fresh.length) {
    const rows = fresh.map((p) => ({ ...p, id: randomUUID() }));
    await db.$transaction([
      db.user.createMany({
        data: rows.map((p) => ({
          id: p.id,
          email: p.email,
          fullName: p.fullName,
          gender: p.gender,
          dateOfBirth: p.dob,
          phone: p.phone,
          accountStatus: 'ACTIVE',
          emailVerifiedAt: new Date('2025-01-01T00:00:00Z'),
        })),
      }),
      db.runner.createMany({ data: rows.map((p) => ({ id: p.id, nationality: p.nationality, club: p.club })) }),
    ]);
    rows.forEach((p) => existing.set(p.email, p.id));
  }
  // Lấy giới tính, ngày sinh từ DB để snapshot khớp với hồ sơ đã lưu.
  const saved = new Map(
    (await db.user.findMany({ where: { email: { in: people.map((p) => p.email) } }, select: { email: true, gender: true, dateOfBirth: true } })).map((u) => [u.email, u]),
  );
  return people.map((p) => ({ ...p, id: existing.get(p.email), gender: saved.get(p.email).gender, dob: saved.get(p.email).dateOfBirth }));
}

function checkpointsFor(km) {
  if (km > 40) return [0, 10, 21.0975, 30, 42.195];
  if (km > 20) return [0, 5, 10, 15, 21.0975];
  if (km >= 10) return [0, 5, 10];
  return [0, 5];
}

// ---------- tạo một giải ----------
async function seedRace(race, orgId, pool, own) {
  const exists = await db.race.findFirst({ where: { name: race.name } });
  if (exists) {
    console.log('Bỏ qua (đã có): ' + race.name);
    return;
  }
  const day = vn(race.date, '00:00');
  const raceId = randomUUID();
  const counters = { orders: 0, finished: 0, dnf: 0, dns: 0, dsq: 0, reads: 0 };
  let chipSeq = 0;
  const chipPrefix = race.date.replaceAll('-', '').slice(2);

  await db.$transaction(
    async (tx) => {
      await tx.race.create({
        data: {
          id: raceId,
          name: race.name,
          description: race.about + '\n\nVĐV và thành tích trong hệ thống là dữ liệu mô phỏng để demo.',
          location: race.location,
          eventDate: vn(race.date, race.distances[0].start),
          registrationOpensAt: addDays(day, -120),
          registrationDeadline: addDays(day, -14),
          protestDeadline: addDays(day, 2),
          organizationUnit: race.unit,
          expectedParticipants: race.expected,
          contactInfo: 'Hotline BTC: 1900 0000 · hotro@sprinthub.local',
          rulesVersion: 'v1',
          liveTrackingEnabled: true,
          organizerId: orgId,
          status: 'COMPLETED',
          createdAt: addDays(day, -150),
          approvalDossier: {
            create: {
              dossierCode: 'HS-' + race.date.replaceAll('-', ''),
              status: 'APPROVED',
              isCommitted100: true,
              confirmedByUserId: orgId,
              confirmedAt: addDays(day, -125),
              stampedFileUrl: 'demo://ho-so-da-dong-dau.pdf',
            },
          },
        },
      });

      // Mỗi VĐV chỉ chạy một cự ly trong một giải.
      const order = [...pool].sort(() => rand() - 0.5);
      let cursor = 0;
      let ownUsed = false;

      for (const [di, d] of race.distances.entries()) {
        const distanceId = randomUUID();
        const gun = vn(race.date, d.start);
        const prefix = d.name === '42K' ? 'M' : d.name === '21K' ? 'H' : d.name === '10K' ? 'T' : 'F';
        await tx.raceDistance.create({
          data: {
            id: distanceId,
            raceId,
            name: d.name,
            distanceKm: d.km,
            entryFee: d.fee,
            capacity: Math.round(race.expected * [0.15, 0.3, 0.3, 0.25][di] || 1000),
            minAge: 18,
            bibPrefix: prefix,
            bibStart: 1,
            bibEnd: 9999,
            gpxFileUrl: `demo://${d.name.toLowerCase()}.gpx`,
            timingClosedAt: new Date(+gun + (d.cut + 0.5) * 3600000),
          },
        });
        const groups = [];
        for (const [label, min, max] of GROUPS) {
          const id = randomUUID();
          groups.push({ id, label, min, max });
          await tx.ageGroup.create({ data: { id, label, minAge: min, maxAge: max, distanceId } });
        }
        const waveId = randomUUID();
        await tx.startWave.create({
          data: { id: waveId, name: 'Wave 1', scheduledStartTime: gun, gunStartTime: gun, status: 'COMPLETED', distanceId },
        });
        const marks = checkpointsFor(d.km);
        const cps = marks.map((km, i) => ({
          id: randomUUID(),
          km,
          type: i === 0 ? 'START' : i === marks.length - 1 ? 'FINISH' : 'CP',
          name: i === 0 ? 'Xuất phát' : i === marks.length - 1 ? 'Về đích' : `Trạm km ${String(Math.round(km * 10) / 10).replace('.', ',')}`,
          cutoff: i === 0 ? null : Math.round(d.cut * 3600 * (km / d.km) * (i === marks.length - 1 ? 1 : 1.08)),
        }));
        await tx.checkpoint.createMany({
          data: cps.map((c, i) => ({
            id: c.id,
            name: c.name,
            sequenceOrder: i + 1,
            cumulativeDistanceKm: c.km,
            checkpointType: c.type,
            cutoffDurationSeconds: c.cutoff,
            isMandatory: true,
            distanceId,
            latitude: race.geo[0] + Math.sin(i) * 0.01 * (c.km / 10),
            longitude: race.geo[1] + Math.cos(i) * 0.01 * (c.km / 10),
          })),
        });

        // VĐV của cự ly này
        const runners = order.slice(cursor, cursor + d.n);
        cursor += d.n;
        if (own && !ownUsed && (d.name === '21K' || di === race.distances.length - 1)) {
          runners[0] = own;
          ownUsed = true;
        }

        const [winM, winF] = d.win.map(hms);
        const rows = runners.map((p, i) => {
          const age = ageOn(p.dob, day);
          const g = groups.find((x) => age >= x.min && age <= x.max) ?? groups[0];
          const ageFactor = 1 + Math.max(0, age - 35) * 0.008;
          const form = Math.exp(normal() * 0.06);
          return { p, i, age, g, score: p.talent * ageFactor * form };
        });
        // Người nhanh nhất mỗi giới về đúng thành tích vô địch đã đưa tin,
        // những người còn lại chậm dần (trung vị khoảng 1,9 lần người nhất).
        for (const sex of ['MALE', 'FEMALE']) {
          const list = rows.filter((r) => r.p.gender === sex).sort((a, b) => a.score - b.score);
          const best = sex === 'MALE' ? winM : winF;
          list.forEach((r, k) => {
            const spread = k === 0 ? 1 : 1 + 0.06 + (r.score / list[0].score - 1) * 0.9 + rand() * 0.05;
            // Giữ người chậm nhất trong giờ giới hạn (COT) của cự ly.
            const ceiling = d.cut * 3600 * 0.97 - 300;
            let t = best * Math.min(spread, 3.4);
            if (t > ceiling * 0.85) t = ceiling * 0.85 + (t - ceiling * 0.85) * 0.3;
            r.chip = Math.round(Math.min(t, ceiling - rand() * 120));
            r.lead = r.chip / best;
          });
        }
        // Thứ tự BIB theo thời điểm đăng ký.
        rows.sort(() => rand() - 0.5);

        const orders = [],
          entries = [],
          pays = [],
          onlines = [],
          chips = [],
          assigns = [],
          raws = [],
          scans = [],
          results = [],
          links = [];
        const boardId = randomUUID();
        for (const [k, r] of rows.entries()) {
          const orderId = randomUUID(),
            payId = randomUUID(),
            chipId = `E28011${chipPrefix}${String(++chipSeq).padStart(5, '0')}`;
          const created = new Date(+addDays(day, -110) + rand() * 95 * 86400000);
          const bib = prefix + String(k + 1);
          orders.push({
            id: orderId,
            raceId,
            shirtSize: pick(AO),
            bibNumber: bib,
            qrCode: 'SH-' + orderId,
            paymentStatus: 'UNPAID',
            approvalStatus: 'APPROVED',
            raceKitStatus: 'RACE_KIT_COLLECTED',
            kitCollectedAt: new Date(+addDays(day, -2) + int(8, 19) * 3600000),
            kitIssuedByStaffId: orgId,
            checkedInAt: new Date(+addDays(day, -2) + int(8, 19) * 3600000),
            waveId,
            submittedByUserId: r.p.id,
            createdAt: created,
            amountDue: d.fee,
            currency: 'VND',
            snapshotState: 'CAPTURED',
            snapshotCapturedAt: created,
            genderCategorySnapshot: r.p.gender,
            ageOnRaceDaySnapshot: r.age,
            ageGroupIdSnapshot: r.g.id,
            ageGroupLabelSnapshot: r.g.label,
            ageGroupMinSnapshot: r.g.min,
            ageGroupMaxSnapshot: r.g.max,
            reservationStatus: 'CONFIRMED',
            acceptedRulesVersion: 'v1',
          });
          entries.push({ registrationId: orderId, runnerId: r.p.id, distanceId });
          pays.push({ id: payId, amount: d.fee, currency: 'VND', status: 'SUCCESS', registrationId: orderId, transactionTime: new Date(+created + int(2, 30) * 60000) });
          onlines.push({ transactionId: payId, gatewayName: 'VNPAY', providerTransactionId: chipPrefix + String(counters.orders + k + 1).padStart(5, '0'), idempotencyKey: 'seed-' + payId });
          chips.push({ chipId, status: 'ASSIGNED', assignedAt: orders.at(-1).kitCollectedAt });
          assigns.push({ chipId, registrationId: orderId, assignedByStaffId: orgId, assignedAt: orders.at(-1).kitCollectedAt });

          // Kết cục: DNS 3%, DNF 3%, DSQ hiếm, còn lại về đích.
          const roll = rand();
          const isOwn = r.p === own_ || r.lead < 1.05; // VĐV của tài khoản thật và nhóm dẫn đầu luôn về đích
          let status = 'FINISHED';
          if (!isOwn && roll < 0.03) status = 'DNS';
          else if (!isOwn && roll < 0.06) status = 'DNF';
          else if (!isOwn && roll < 0.067) status = 'DSQ';
          // Người nhanh đứng đầu khối xuất phát nên qua thảm sau súng vài giây.
          const delay = Math.min(300, Math.round(Math.max(0, r.lead - 1.08) * 180 + rand() * 6));
          const startAt = +gun + delay * 1000 + int(0, 999);
          const passages = [];
          let reached = cps.length;
          if (status === 'DNS') reached = 0;
          if (status === 'DNF') reached = int(1, cps.length - 1);
          for (let c = 0; c < reached; c++) {
            const frac = cps[c].km / d.km;
            const ts = new Date(startAt + Math.round(r.chip * 1000 * Math.pow(frac, 1.03) * (c && c < cps.length - 1 ? 1 + normal() * 0.01 : 1)));
            const rawId = randomUUID();
            const code = `seed-${orderId.slice(0, 8)}-${c}`;
            raws.push({ id: rawId, scanCode: code, chipId, checkpointId: cps[c].id, readerId: `reader-${cps[c].type.toLowerCase()}-${c + 1}`, deviceTimestamp: ts, serverReceivedAt: new Date(+ts + int(300, 2500)), syncSource: 'RFID_READER_LIVE', seqNo: k * 10 + c });
            scans.push({ chipId, checkpointId: cps[c].id, scanCode: code, rawTimestamp: ts, serverReceivedAt: new Date(+ts + int(300, 2500)), syncSource: 'RFID_READER_LIVE', passageStatus: 'VALID', selectedRawReadId: rawId });
            passages.push({ checkpointId: cps[c].id, selectedRawReadId: rawId, validForProgress: true, timestamp: ts.toISOString(), cutoffSeconds: cps[c].cutoff });
          }
          counters.reads += passages.length;
          const finished = status === 'FINISHED';
          const finish = finished ? +new Date(passages.at(-1).timestamp) : null;
          const chipMs = finished ? finish - +new Date(passages[0].timestamp) : null;
          const gunMs = finished ? finish - +gun : null;
          const resultId = randomUUID();
          results.push({
            id: resultId,
            competitionStatus: status,
            chipTimeMs: chipMs === null ? null : BigInt(chipMs),
            gunTimeMs: gunMs === null ? null : BigInt(gunMs),
            chipTimeSeconds: chipMs === null ? null : Math.ceil(chipMs / 1000),
            gunTimeSeconds: gunMs === null ? null : Math.ceil(gunMs / 1000),
            statusConfirmedById: finished ? null : orgId,
            statusReason:
              status === 'DNS' ? 'Không có lượt đọc nào trên đường chạy.' : status === 'DNF' ? 'Dừng thi đấu, không qua trạm ' + cps[reached].name + '.' : status === 'DSQ' ? 'Không qua đủ trạm bắt buộc theo điều lệ (cắt đường chạy).' : null,
            timingPrecision: 'MILLISECONDS',
            snapshotState: 'CAPTURED',
            genderCategorySnapshot: r.p.gender,
            ageOnRaceDaySnapshot: r.age,
            ageGroupIdSnapshot: r.g.id,
            ageGroupLabelSnapshot: r.g.label,
            ageGroupMinSnapshot: r.g.min,
            ageGroupMaxSnapshot: r.g.max,
            distanceKmSnapshot: d.km,
            waveIdSnapshot: waveId,
            gunStartTimeSnapshot: gun,
            timingEvidence: { chipId, flags: [], passages, temporaryStart: null, ...(finished ? {} : { isManualDecisionLocked: true }) },
          });
          links.push({ athleteResultId: resultId, leaderboardVersionId: boardId, registrationId: orderId });
          counters[status === 'FINISHED' ? 'finished' : status.toLowerCase()]++;
        }
        counters.orders += rows.length;

        await tx.registrationOrder.createMany({ data: orders });
        await tx.registrationEntry.createMany({ data: entries });
        await tx.paymentTransaction.createMany({ data: pays });
        await tx.onlinePayment.createMany({ data: onlines });
        for (const o of orders)
          await tx.registrationOrder.update({
            where: { id: o.id },
            data: { paymentStatus: 'PAID', settledPaymentTransactionId: pays.find((p) => p.registrationId === o.id).id },
          });
        await tx.rfidChip.createMany({ data: chips });
        await tx.chipAssignment.createMany({ data: assigns });
        await tx.rawChipRead.createMany({ data: raws });
        await tx.checkpointScan.createMany({ data: scans });

        // Bảng kết quả v1: tạo nháp, xác minh, chốt, công bố.
        const finalAt = new Date(+gun + (d.cut + 2) * 3600000);
        await tx.leaderboardVersion.create({ data: { id: boardId, distanceId, versionNumber: 1, createdByUserId: orgId, createdAt: finalAt } });
        await tx.raceDistance.update({ where: { id: distanceId }, data: { currentLeaderboardVersionId: boardId } });
        await tx.athleteResult.createMany({ data: results });
        await tx.leaderboardEntry.createMany({ data: links });
        await tx.$executeRaw`
          WITH ranks AS (
            SELECT a.id,
              rank() OVER (PARTITION BY gender_category_snapshot ORDER BY gun_time_seconds)::int AS gender_place,
              rank() OVER (PARTITION BY gender_category_snapshot, age_group_id_snapshot ORDER BY chip_time_seconds)::int AS age_place
            FROM athlete_results a
            JOIN leaderboard_entries e ON e.athlete_result_id = a.id
            WHERE e.leaderboard_version_id = ${boardId} AND a.competition_status = 'FINISHED'
          )
          UPDATE athlete_results a SET gender_rank = r.gender_place, age_group_rank = r.age_place
          FROM ranks r WHERE a.id = r.id`;
        await tx.leaderboardVersion.update({ where: { id: boardId }, data: { status: 'VERIFIED' } });
        await tx.leaderboardVersion.update({ where: { id: boardId }, data: { status: 'FINAL', finalizedAt: finalAt } });
        const pub = await tx.leaderboardVersion.update({
          where: { id: boardId },
          data: { status: 'PUBLISHED', publishedAt: new Date(+finalAt + 3600000) },
        });
        await tx.raceDistance.update({ where: { id: distanceId }, data: { firstPublishedAt: pub.publishedAt } });
      }
    },
    { timeout: 300000, maxWait: 20000 },
  );
  console.log(
    `Đã tạo: ${race.name} · ${counters.orders} VĐV · về đích ${counters.finished}, DNF ${counters.dnf}, DNS ${counters.dns}, DSQ ${counters.dsq} · ${counters.reads} lượt đọc`,
  );
}

let own_ = null;
try {
  const orgId = await organizer();
  const pool = await runnerPool(700);
  if (opt.vdv) {
    const u = await db.user.findUnique({ where: { email: opt.vdv.toLowerCase() }, include: { runner: true } });
    if (!u?.runner) throw new Error('Không tìm thấy tài khoản VĐV ' + opt.vdv);
    if (!u.gender || !u.dateOfBirth) throw new Error('Tài khoản VĐV cần có giới tính và ngày sinh trong hồ sơ.');
    own_ = { id: u.id, email: u.email, gender: u.gender, dob: u.dateOfBirth, talent: 1.1 };
  }
  for (const race of RACES) await seedRace(race, orgId, pool, own_);
  console.log('Xong.');
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
