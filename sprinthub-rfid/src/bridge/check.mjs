import { parseArgs } from 'node:util';
import { connectionOptions, loadBridgeConfig } from './config.mjs';
import { connectDecoder } from './connection.mjs';
import { identify, readSnapshot } from './collect.mjs';
import { antennaReady, observation } from './sprinthub.mjs';

async function inspectDevice({ id, boxId, host, port, ranges }, noTags) {
  const address = host.includes(':') ? '[' + host + ']' : host;
  const lines = [id + '  ' + boxId + '  ' + address + ':' + port];
  let connection;
  try {
    connection = await connectDecoder({ host, port });
    lines.push('TCP OK');
    const identity = await identify(connection, boxId);
    lines.push('Giao thức ' + identity.version + ' OK, BoxId OK');
    const sample = await readSnapshot(connection, identity);
    const rule = ranges.find(
      (r) => r.fromFile <= sample.file && sample.file <= r.end,
    );
    const clock = observation(sample, rule);
    const issues = [];
    lines.push(
      'Tệp ' +
        sample.file +
        ', ' +
        sample.mode +
        ', đầu đọc ' +
        (sample.readerHealthy ? 'OK' : 'LỖI') +
        ', đồng hồ ' +
        (sample.clockRunning ? 'đang chạy' : 'đã dừng') +
        ' (' +
        sample.timeSource +
        ')',
    );
    lines.push('Ăng-ten ' + sample.antennas);
    if (!antennaReady(sample.antennas, rule?.requiredAntennas))
      issues.push('Thiếu ăng-ten UHF cần thiết.');
    if (noTags) issues.push('Thiếu ánh xạ thẻ của giải.');
    if (!rule) issues.push('Tệp hiện tại nằm ngoài khoảng được gán cho trạm.');
    if (sample.mode !== 'OPERATION') issues.push('Chưa ghi lượt thi đấu.');
    if (!sample.readerHealthy) issues.push('Đầu đọc báo lỗi.');
    if (!sample.clockRunning) issues.push('Đồng hồ đã dừng.');
    if (clock.offsetMs === null || clock.uncertaintyMs === null) {
      issues.push(
        'Chưa đo được độ lệch. Kiểm tra mốc giờ, UTC offset và tệp thiết bị.',
      );
    } else {
      const upperBound = Math.abs(clock.offsetMs) + clock.uncertaintyMs;
      lines.push(
        'Decoder so với bridge: ' +
          (clock.offsetMs >= 0 ? '+' : '') +
          clock.offsetMs +
          ' ms ± ' +
          clock.uncertaintyMs +
          ' ms',
      );
      if (upperBound > 2000)
        issues.push('Độ lệch tính cả sai số vượt 2.000 ms.');
      else if (upperBound > 500)
        issues.push('Độ lệch tính cả sai số vượt 500 ms.');
    }
    lines.push(...issues);
    return { lines, connected: true, ready: issues.length === 0 };
  } catch (error) {
    lines.push(
      (connection ? 'Kiểm tra decoder' : 'TCP') + ' lỗi: ' + error.message,
    );
    return { lines, connected: !!connection, ready: false };
  } finally {
    connection?.close();
  }
}

async function main() {
  const { values } = parseArgs({ options: connectionOptions });
  const { target, devices, mapping } = loadBridgeConfig(values);
  console.log('SprintHub RFID — Kiểm tra thiết bị qua TCP');
  const noTags = target && !mapping.tagRaces.has(target.raceId);
  if (noTags)
    console.error(
      'Thiếu ánh xạ thẻ cho giải ' + target.raceId + ' trong --mapping.',
    );
  const results = await Promise.all(
    devices.map((d) => inspectDevice(d, noTags)),
  );
  for (const { lines, ready } of results) {
    console.log(
      '\n' + (ready ? '[OK] ' : '[CHƯA SẴN SÀNG] ') + lines.join('\n  '),
    );
  }
  const connected = results.filter((r) => r.connected).length;
  const ready = results.filter((r) => r.ready).length;
  console.log(
    '\nKết nối TCP ' +
      connected +
      '/' +
      devices.length +
      ' · Thiết bị sẵn sàng tại chỗ ' +
      ready +
      '/' +
      devices.length,
  );
  console.log(
    'Chưa kiểm tra khóa trạm và đồng hồ với máy chủ. Khi chạy bridge, xem API-56 trước khi xuất phát.',
  );
  if (noTags || ready !== devices.length) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
