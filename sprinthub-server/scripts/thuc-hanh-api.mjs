// Kịch bản thực hành Sprinthub: tạo giải → đăng ký → thanh toán → BIB → chip → bấm giờ → công bố kết quả.
// Cách chạy: chép file này vào sprinthub-server/scripts/, bật server (npm run start:dev), rồi trong sprinthub-server:
//   node scripts/thuc-hanh-api.mjs
// Script chỉ dùng database phát triển đang cấu hình trong .env. Mỗi lần chạy tạo 2 tài khoản mới và 1 giải mới.
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { provisionStationKey } from './station-credential.mjs';

const BASE = process.env.API_URL ?? 'http://localhost:3001/api/v1';
const PASSWORD = 'ChayBoMoiNgay!2026';
const db = new PrismaClient();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (h = 0) => new Date(Date.now() + h * 3600e3).toISOString();

async function call(label, method, path, { token, body, form, idem, headers } = {}) {
  const h = { ...(headers ?? {}) };
  if (token) h.Authorization = 'Bearer ' + token;
  if (idem) h['Idempotency-Key'] = randomUUID();
  let payload;
  if (form) {
    payload = new FormData();
    for (const [k, v] of Object.entries(form)) v instanceof Blob ? payload.append(k, v, v.name) : payload.append(k, String(v));
  } else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + path, { method, headers: h, body: payload });
  const type = res.headers.get('content-type') ?? '';
  const data = type.includes('json') ? await res.json() : await res.arrayBuffer();
  console.log(`\n[${label}] ${method} ${path} → ${res.status}`);
  console.log(type.includes('json') ? JSON.stringify(data).slice(0, 400) : `(tệp ${type}, ${data.byteLength} byte)`);
  if (!res.ok) throw new Error(`${label} thất bại: ${res.status}`);
  return data;
}
const file = (bytes, name, type) => Object.assign(new Blob([bytes], { type }), { name });
// Ảnh PNG 1x1 hợp lệ, dùng làm "bản có dấu mộc" và "biên lai chuyển khoản".
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');

async function account(email, hoTen) {
  await call('API-01 đăng ký', 'POST', '/auth/register', { body: { email, password: PASSWORD, confirmPassword: PASSWORD, hoTen, sdt: '0901234567' } });
  let link;
  for (let i = 0; i < 20 && !link; i++) {
    await sleep(500);
    for (const f of fs.existsSync('.local-mail') ? fs.readdirSync('.local-mail') : []) {
      const mail = JSON.parse(fs.readFileSync('.local-mail/' + f, 'utf8'));
      if (mail.to === email || JSON.stringify(mail).includes(email)) link = mail.link;
    }
  }
  if (!link) throw new Error('Không thấy thư xác thực trong .local-mail (kiểm tra MAIL_MODE=local, MAIL_WORKER_ENABLED=true)');
  await call('API-02 xác thực email', 'POST', '/auth/verify-email', { body: { token: link.split('#token=')[1] } });
  const login = await call('API-04 đăng nhập', 'POST', '/auth/login', { body: { email, password: PASSWORD } });
  return { id: login.user.id, token: login.accessToken };
}

// Hai lượt nhịp tim liên tiếp để server đo được độ lệch đồng hồ (4 mốc t1..t4).
async function heartbeat(maTram, key, extra = {}) {
  const H = { 'X-Station-Api-Key': key };
  const base = { maDauDoc: 'R1', isReady: true, pendingBufferCount: 0, lastCapturedSeq: 0, lastAckedSeq: 0, ...extra };
  const t1 = new Date().toISOString();
  const first = await (await fetch(`${BASE}/rfid/stations/${maTram}/heartbeat`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...base, t1ClientSendTime: t1 }) })).json();
  const t4 = new Date().toISOString();
  return call('API-57 nhịp tim trạm', 'POST', `/rfid/stations/${maTram}/heartbeat`, { headers: H, body: { ...base, t1ClientSendTime: new Date().toISOString(), prevT1: t1, prevT2: first.t2ServerReceiveTime, prevT3: first.t3ServerTransmitTime, prevT4ClientReceiveTime: t4 } });
}

try {
  const tag = Date.now().toString(36);
  console.log('=== 1. Tài khoản');
  const btc = await account(`btc-${tag}@example.com`, 'Ban Tổ Chức Demo');
  await db.organizer.create({ data: { id: btc.id } }); // không có API cấp quyền BTC
  console.log('→ Đã thêm vai trò BTC bằng Prisma (bảng organizers)');
  const vdv = await account(`vdv-${tag}@example.com`, 'Nguyễn Văn An');
  await call('API-10 bổ sung hồ sơ', 'PUT', '/users/me/profile', { token: vdv.token, body: { hoTen: 'Nguyễn Văn An', sdt: '0901234567', gioiTinh: 'MALE', ngaySinh: '1998-08-20' } });

  console.log('\n=== 2. BTC tạo và cấu hình giải');
  const race = await call('API-16 tạo giải', 'POST', '/organizer/races', { token: btc.token, body: {
    tenGiai: 'Sprinthub Demo Run ' + tag, moTa: 'Giải chạy thử', dieuLeUrl: 'https://example.com/dieu-le.pdf', phienBanDieuLe: '1.0',
    diaDiem: 'TP. Hồ Chí Minh', thoiGianToChuc: iso(48), hanMoDangKy: iso(-1), hanDongDangKy: iso(24), donViToChuc: 'CLB Chạy bộ',
    quyMoDuKien: 100, thongTinLienHe: '0901234567', choPhepTheoDoiTrucTiep: true } });
  const dist = await call('API-22 tạo cự ly', 'POST', `/organizer/races/${race.maGiai}/distances`, { token: btc.token, body: { tenCuLy: '5K', chieuDaiKm: 5, lePhi: 200000, sucChua: 50, tuoiToiThieu: 16, tienToBib: 'A', bibTu: 1, bibDen: 999 } });
  await call('API-25 nhóm tuổi', 'PUT', `/organizer/distances/${dist.maCuLy}/age-groups`, { token: btc.token, body: { ageGroups: [
    { tenNhom: 'Nam 16–39', gioiTinhPhanHang: 'MALE', tuoiMin: 16, tuoiMax: 39 }, { tenNhom: 'Nam 40+', gioiTinhPhanHang: 'MALE', tuoiMin: 40, tuoiMax: 99 },
    { tenNhom: 'Nữ 16–39', gioiTinhPhanHang: 'FEMALE', tuoiMin: 16, tuoiMax: 39 }, { tenNhom: 'Nữ 40+', gioiTinhPhanHang: 'FEMALE', tuoiMin: 40, tuoiMax: 99 }] } });
  const st = (i, loai, km) => ({ tenTram: loai, thuTuTram: i, loaiTram: loai, khoangCachCongDonKm: km, gioiHanCotPhut: 120, viDo: 10.77 + i / 100, kinhDo: 106.69 });
  const gpx = '<gpx version="1.1"><trk><trkseg><trkpt lat="10.77" lon="106.69"/><trkpt lat="10.80" lon="106.70"/></trkseg></trk></gpx>';
  const route = await call('API-27 GPX và trạm', 'PUT', `/organizer/distances/${dist.maCuLy}/route-checkpoints`, { token: btc.token, form: { checkpoints: JSON.stringify([st(1, 'START', 0), st(2, 'CP', 2.5), st(3, 'FINISH', 5)]), tepGPX: file(gpx, 'route.gpx', 'application/gpx+xml') } });
  const cps = route.checkpoints.map((c) => c.maTram);
  const wave = await call('API-30 tạo wave', 'POST', `/organizer/distances/${dist.maCuLy}/waves`, { token: btc.token, body: { tenWave: 'Wave A', gioDuKien: iso(48) } });
  await call('API-20 tải hồ sơ Word', 'POST', `/organizer/races/${race.maGiai}/dossier/pending-word`, { token: btc.token });
  await call('API-21 nộp bản có dấu', 'POST', `/organizer/races/${race.maGiai}/dossier/submit-proof`, { token: btc.token, form: { camKet100: true, fileDauMoc: file(PNG, 'dau-moc.png', 'image/png') } });
  await call('API-12 giải công khai', 'GET', '/public/races?page=1&limit=10');

  console.log('\n=== 3. VĐV đăng ký và chuyển khoản');
  const reg = await call('API-38 đăng ký', 'POST', '/registrations', { token: vdv.token, idem: true, body: { coAo: 'M', maCuLy: dist.maCuLy, dongYDieuLe: true, phienBanDieuLe: '1.0' } });
  await call('API-44 gửi biên lai', 'POST', '/payments/manual-transfer', { token: vdv.token, idem: true, form: { maDangKy: reg.maDangKy, ghiChuChuyenKhoan: 'CK 200000', fileAnhBienLai: file(PNG, 'bien-lai.png', 'image/png') } });

  console.log('\n=== 4. BTC đối soát, duyệt, cấp BIB, gán chip');
  const pending = await call('API-47 giao dịch chờ', 'GET', `/organizer/races/${race.maGiai}/payments/pending-reconciliation`, { token: btc.token });
  await call('API-48 đối soát', 'PATCH', `/organizer/payments/${pending.items[0].maGiaoDich}/reconcile`, { token: btc.token, body: { isValid: true } });
  const approved = await call('API-49 duyệt + BIB', 'POST', `/organizer/registrations/${reg.maDangKy}/approve`, { token: btc.token, body: { maWave: wave.maWave } });
  const chip = 'E200-' + tag;
  await call('API-53 gán chip', 'POST', '/staff/race-kit/bind-chip', { token: btc.token, body: { maDangKy: reg.maDangKy, maChip: chip } });
  await call('API-55 bàn giao race-kit', 'POST', '/staff/race-kit/confirm-handover', { token: btc.token, body: { maDangKy: reg.maDangKy } });

  console.log('\n=== 5. Ngày thi đấu');
  const keys = [];
  for (const c of cps) keys.push(await provisionStationKey(db, c)); // giống npm run station:key -- <maTram>
  console.log('→ Đã cấp X-Station-Api-Key cho 3 trạm');
  for (const [i, c] of cps.entries()) await heartbeat(c, keys[i]);
  await call('API-58 bấm giờ súng', 'POST', `/operator/waves/${wave.maWave}/gun-start`, { token: btc.token, idem: true, body: { expectedWaveStatus: 'WAITING' } });
  for (const [i, wait] of [[0, 1500], [1, 4000], [2, 5000]]) {
    await sleep(wait); // lượt đọc không được ở tương lai, nên chờ thật
    await call('API-61 lượt đọc chip', 'POST', '/rfid/reads', { headers: { 'X-Station-Api-Key': keys[i] }, body: {
      maLuotDoc: randomUUID(), maChip: chip, timestampGoc: new Date().toISOString(), seqNo: i + 1, maTram: cps[i], maDauDoc: 'R1', nguonDongBo: 'ONLINE_READER' } });
  }
  await call('API-90 theo dõi trực tiếp', 'GET', `/public/races/${race.maGiai}/leaderboard?soBIB=${approved.soBib}`);
  const closed = await call('API-60 đóng cự ly', 'POST', `/operator/distances/${dist.maCuLy}/close`, { token: btc.token, body: { action: 'CLOSE' } });
  for (const [i, c] of cps.entries()) await heartbeat(c, keys[i], { lastCapturedSeq: i + 1, lastAckedSeq: i + 1, reconciledForCloseAt: closed.closedAt });

  console.log('\n=== 6. Kết quả');
  const board = await call('API-65 tính kết quả', 'POST', `/operator/distances/${dist.maCuLy}/recalculate`, { token: btc.token });
  await call('API-66 bất thường', 'GET', `/operator/distances/${dist.maCuLy}/anomalies`, { token: btc.token });
  await call('API-69 xác minh', 'POST', `/operator/result-boards/${board.maPhienBan}/verify`, { token: btc.token });
  await call('API-70 chốt', 'POST', `/organizer/result-boards/${board.maPhienBan}/finalize`, { token: btc.token, body: {} });
  await call('API-71 công bố', 'POST', `/organizer/result-boards/${board.maPhienBan}/publish`, { token: btc.token });
  await call('API-90 bảng xếp hạng', 'GET', `/public/distances/${dist.maCuLy}/leaderboard?rankingType=OVERALL_GUN&gioiTinh=MALE`);
  console.log(`\nXONG. maGiai=${race.maGiai} maCuLy=${dist.maCuLy} BIB=${approved.soBib}. Mở Swagger để xem tiếp bằng các mã này.`);
} catch (e) {
  console.error('\nDỪNG:', e.message);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
