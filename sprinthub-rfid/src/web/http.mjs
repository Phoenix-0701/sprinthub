import { readFileSync } from 'node:fs';
import { withReceipts } from './receipts.mjs';

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
].map(([path, [name, type]]) => [path, { type, body: readFileSync(new URL(name, import.meta.url)) }]));

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw fail(415, 'Yêu cầu cần dùng application/json.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2048) throw fail(413, 'Nội dung yêu cầu quá lớn.');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* Respond with the same message for malformed JSON. */ }
  throw fail(400, 'Nội dung JSON không hợp lệ.');
}

function snapshot({ id, name, boxId, decoder, port, lanConnected }) {
  return { id, name, boxId, port, lanConnected, relativeClock: decoder.relativeClock, mode: decoder.mode, file: decoder.fileNumber, count: decoder.count };
}

function cursor(params) {
  if (!params.has('file') && !params.has('number')) return null;
  const values = ['file', 'number'].map((key) => {
    const value = params.get(key);
    const n = Number(value);
    if (!/^\d+$/.test(value ?? '') || n < 1 || !Number.isSafeInteger(n)) {
      throw fail(400, 'Vị trí trang lịch sử không hợp lệ.');
    }
    return n;
  });
  return { file: values[0], number: values[1] };
}

export function controlHandler(devices, bridgeDb) {
  return async (req, res) => {
    try {
      const host = req.headers.host ?? '';
      if (!/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(host)) throw fail(403, 'Chỉ dùng trên máy demo.');
      const base = 'http://' + host;
      const { pathname, searchParams } = new URL(req.url, base);
      res.setHeader('Cache-Control', 'no-store');
      if (req.method === 'GET') {
        const file = files.get(pathname);
        if (file) {
          res.writeHead(200, { 'Content-Type': file.type });
          res.end(file.body);
          return;
        }
        if (pathname === '/api/stations') return send(res, 200, [...devices.values()].map(snapshot));
      }
      const match = /^\/api\/stations\/(START|CP1|FINISH)\/(history|mode|scans|lan|new-file|clock)$/.exec(pathname);
      if (!match) return send(res, 404, { error: 'Không tìm thấy đường dẫn.' });
      const device = devices.get(match[1]);
      if (match[2] === 'history' && req.method === 'GET') {
        const page = device.decoder.history(cursor(searchParams));
        return send(res, 200, withReceipts(page, device.boxId, bridgeDb));
      }
      if (req.method !== 'POST' || match[2] === 'history') {
        return send(res, 405, { error: 'Phương thức không phù hợp.' });
      }
      if (req.headers.origin && req.headers.origin !== base) throw fail(403, 'Nguồn yêu cầu không hợp lệ.');
      const body = await readJson(req);
      if (match[2] === 'lan') {
        if (device.id !== 'CP1') throw fail(404, 'Chức năng ngắt LAN dành cho CP1.');
        if (typeof body.connected !== 'boolean') throw fail(400, 'Trạng thái LAN không hợp lệ.');
        device.setLan(body.connected);
        return send(res, 200, snapshot(device));
      }
      if (match[2] === 'new-file') {
        if (device.decoder.mode !== 'OPERATION') throw fail(409, 'Chuyển sang OPERATION để mở tệp mới.');
        if (body.currentFile !== device.decoder.fileNumber) throw fail(409, 'Tệp hiện hành đã thay đổi, hãy kiểm tra lại.');
        device.decoder.newFile();
        return send(res, 201, snapshot(device));
      }
      if (match[2] === 'clock') {
        if (typeof body.relative !== 'boolean') throw fail(400, 'Kiểu đồng hồ không hợp lệ.');
        if (device.decoder.mode !== 'TEST') throw fail(409, 'Chỉ đổi đồng hồ khi thảm ở TEST.');
        device.decoder.setRelativeClock(body.relative);
        return send(res, 200, snapshot(device));
      }
      if (match[2] === 'mode') {
        if (!['TEST', 'OPERATION'].includes(body.mode)) throw fail(400, 'Chế độ không hợp lệ.');
        if (body.mode === 'TEST') device.decoder.stop();
        else device.decoder.start();
        return send(res, 200, snapshot(device));
      }
      if (typeof body.code !== 'string' || !/^[\w-]{1,80}$/.test(body.code)) {
        throw fail(400, 'Mã thẻ cần 1–80 ký tự chữ, số, gạch ngang hoặc gạch dưới.');
      }
      const eventId = body.eventId === undefined ? '8801' : body.eventId;
      if (typeof eventId !== 'string' || !/^\d{0,24}$/.test(eventId)) throw fail(400, 'Mã bộ BIB phải là chuỗi chữ số hoặc rỗng.');
      const number = device.decoder.crossMat({ code: body.code, eventId });
      return send(res, number === null ? 200 : 201, { station: snapshot(device), number, code: body.code });
    } catch (error) {
      if (!error.status) console.error(error.message);
      if (!res.destroyed) send(res, error.status ?? 500, { error: error.status ? error.message : 'Lỗi khi đọc hoặc ghi dữ liệu thiết bị.' });
    }
  };
}
