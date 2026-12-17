import { validDeviceDate } from './device-date.mjs';
const version = '2.9';
const batchSize = 64;

function unsigned(text, minimum = 0) {
  const number = Number(text);
  if (
    !/^\d+$/.test(text) ||
    !Number.isSafeInteger(number) ||
    number < minimum
  ) {
    throw new Error('Số thứ tự, số lượng hoặc số tệp không hợp lệ: ' + text);
  }
  return number;
}

function clock(date, time) {
  if (
    !validDeviceDate(date) ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}$/.test(time)
  ) {
    throw new Error('Decoder trả sai định dạng ngày giờ.');
  }
  return { date, time };
}

async function fields(connection, command, length) {
  const parts = (await connection.request(command)).split(';');
  if (parts[0] !== command.split(';')[0] || parts.length !== length) {
    throw new Error('Phản hồi không hợp lệ cho ' + command);
  }
  return parts;
}

export async function identify(connection, expectedId) {
  const protocol = await fields(connection, 'GETPROTOCOL', 4);
  if (!protocol.slice(1).every((v) => /^\d+\.\d+$/.test(v))) {
    throw new Error('Thông tin phiên bản giao thức không hợp lệ.');
  }
  const [, selected] = await fields(connection, 'SETPROTOCOL;' + version, 4);
  if (selected !== version)
    throw new Error('Decoder chưa chấp nhận giao thức ' + version);
  const [, group, key, boxName, boxId] = await fields(
    connection,
    'GETCONFIG;GENERAL;BOXNAME',
    5,
  );
  if (group !== 'GENERAL' || key !== 'BOXNAME' || boxId !== expectedId) {
    throw new Error('Chờ hộp ' + expectedId + ', nhận ' + boxId);
  }
  return { boxId, boxName, version };
}

export function parsePassing(line) {
  const f = line.split(';');
  if (f.length !== 20 || !f[1] || f[8] !== '0' || !f[19]) {
    throw new Error('Passing không đúng cấu trúc 20 trường của thẻ thụ động.');
  }
  return {
    boxId: f[19],
    file: unsigned(f[17], 1),
    number: unsigned(f[0], 1),
    code: f[1],
    ...clock(f[2], f[3]),
    eventId: f[4],
    raw: line + '\r\n',
  };
}

function parseFileList(line) {
  const [command, total, ...entries] = line.split(';');
  if (command !== 'LISTFILES' || unsigned(total) !== entries.length)
    throw new Error('LISTFILES thiếu mục.');
  const seen = new Set();
  return entries
    .map((entry) => {
      const fields = entry.split(',');
      if (fields.length !== 4) throw new Error('Mục LISTFILES sai định dạng.');
      const file = unsigned(fields[0], 1);
      if (seen.has(file)) throw new Error('LISTFILES lặp số tệp ' + file);
      seen.add(file);
      return { file, count: unsigned(fields[1]) };
    })
    .sort((a, b) => a.file - b.file);
}

async function collectFile(
  connection,
  store,
  station,
  boxId,
  file,
  count,
  fromHistory,
) {
  let last = store.cursor(boxId, file);
  if (last > count) throw new Error('Số lượt trên hộp nhỏ hơn con trỏ đã lưu.');
  let added = 0;
  while (last < count) {
    const first = last + 1;
    const size = Math.min(count - last, batchSize);
    const range = first + ':' + size;
    const lines = fromHistory
      ? await connection.request(
          'GETFILE;' + file + ';' + range,
          size,
          'GETFILE;' + file,
        )
      : await connection.request(range, size);
    const receivedAt = new Date().toISOString();
    let rows;
    try {
      if (lines.length !== size)
        throw Error('Dải trả về thiếu lượt hoặc sai thứ tự.');
      rows = lines.map((line, i) => {
        const f = line.split(';');
        // Only a complete frame has unambiguous source and sequence offsets.
        if (
          f.length !== 20 ||
          f[19] !== boxId ||
          unsigned(f[17], 1) !== file ||
          unsigned(f[0], 1) !== first + i
        )
          throw Error('Không xác định đúng hộp, tệp hoặc thứ tự passing.');
        try {
          return parsePassing(line);
        } catch (error) {
          return {
            boxId,
            file,
            number: first + i,
            raw: line + '\r\n',
            code: '',
            date: '',
            time: '',
            eventId: '',
            parseError: error.message,
          };
        }
      });
    } catch (error) {
      store.quarantine?.(boxId, file, first, lines, receivedAt, error.message);
      throw error;
    }
    added += store.saveBatch(station, boxId, file, rows, receivedAt);
    last += size;
  }
  return { last, added };
}

// Also used by bridge:check. No passing downloads, state changes or persistence.
export async function readSnapshot(connection, identity) {
  const [, mode] = await fields(connection, 'GETMODE', 2);
  const before = Date.now();
  const monotonic = performance.now();
  const [, date, time] = await fields(connection, 'GETTIME', 3);
  const after = Date.now();
  const elapsed = performance.now() - monotonic;
  const clockSample = {
    midpoint: (before + after) / 2,
    uncertaintyMs:
      Math.abs(after - before - elapsed) > 5
        ? null
        : Math.ceil(elapsed / 2 + 1),
  };
  const [, systemDate, systemTime, offset] = await fields(
    connection,
    'GETSYSTIME',
    4,
  );
  const status = await fields(connection, 'GETSTATUS', 24);
  const [, countText, fileText] = await fields(connection, 'PASSINGS', 3);
  const file = unsigned(fileText, 1);
  const count = unsigned(countText);
  const modes = { TEST: '0', OPERATION: '1' };
  if (
    !Object.hasOwn(modes, mode) ||
    modes[mode] !== status[5] ||
    unsigned(status[6], 1) !== file
  ) {
    throw new Error(
      'Chế độ hoặc tệp thay đổi trong lúc lấy trạng thái. Cần đọc lại.',
    );
  }
  if (!/^[01]{8}$/.test(status[4]))
    throw new Error('Trạng thái ăng-ten không hợp lệ.');
  const sources = ['MANUAL', 'GPS', 'GPS_ESTIMATED'];
  if (
    !/^[012]$/.test(status[21]) ||
    !/^[+-](?:[01]\d|2[0-3]):[0-5]\d$/.test(offset) ||
    ![status[7], status[9], status[20]].every(
      (flag) => flag === '0' || flag === '1',
    )
  ) {
    throw new Error('Trạng thái đầu đọc hoặc đồng hồ không hợp lệ.');
  }
  return {
    ...identity,
    mode,
    file,
    count,
    clockSample,
    timingClock: clock(date, time),
    systemClock: { ...clock(systemDate, systemTime), offset },
    antennas: status[4],
    gpsFix: status[7] === '1',
    readerHealthy: status[9] === '1',
    clockRunning: status[20] === '1',
    timeSource: sources[Number(status[21])],
  };
}

export async function collectCurrent(
  connection,
  store,
  station,
  identity,
  previousFile = null,
  verifyClosed = null,
  guard = null,
) {
  const snapshot = await readSnapshot(connection, identity);
  const { mode, file, count } = snapshot;
  // Never let unrelated history stall a live race. Standalone capture still archives all files.
  const assigned = (entry) =>
    !guard?.includesFile || guard.includesFile(entry.file);
  const saved = guard?.inventory;
  if (
    saved &&
    (mode !== 'TEST' ||
      !saved.some((entry) => entry.file === file && entry.count === count))
  ) {
    guard.invalidate();
  }
  store.observe(station, snapshot);
  let recovered = 0;
  let inventory;
  if (previousFile !== file || verifyClosed) {
    inventory = parseFileList(await connection.request('LISTFILES'));
    if (
      saved &&
      JSON.stringify(saved) !== JSON.stringify(inventory.filter(assigned))
    ) {
      guard.invalidate();
    }
    const current = inventory.find((f) => f.file === file);
    if (!current || current.count < count)
      throw new Error('Danh sách tệp không khớp với PASSINGS.');
    for (const entry of inventory) {
      if (entry.file >= file || !assigned(entry)) continue;
      const batch = await collectFile(
        connection,
        store,
        station,
        identity.boxId,
        entry.file,
        entry.count,
        true,
      );
      recovered += batch.added;
    }
  }
  const current = assigned({ file })
    ? await collectFile(
        connection,
        store,
        station,
        identity.boxId,
        file,
        count,
        false,
      )
    : { last: store.cursor(identity.boxId, file), added: 0 };
  let verifiedInventory = null;
  if (verifyClosed && mode === 'TEST') {
    const end = parseFileList(await connection.request('LISTFILES'));
    const scoped = end.filter(assigned);
    const present = new Set(scoped.map((entry) => entry.file));
    const [, finalMode] = await fields(connection, 'GETMODE', 2);
    if (
      finalMode === 'TEST' &&
      end.at(-1)?.file === file &&
      JSON.stringify(scoped) === JSON.stringify(inventory.filter(assigned)) &&
      scoped.every(
        (entry) => store.cursor(identity.boxId, entry.file) === entry.count,
      ) &&
      store
        .knownFiles(identity.boxId)
        .filter(assigned)
        .every((known) => present.has(known.file))
    ) {
      verifiedInventory = scoped;
    }
  }
  return {
    ...snapshot,
    verifiedInventory,
    verifiedForCloseAt: verifiedInventory ? verifyClosed : null,
    last: current.last,
    added: recovered + current.added,
    recovered,
  };
}
