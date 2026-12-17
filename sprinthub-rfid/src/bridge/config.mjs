import { routes, configureCourses } from './routes.mjs';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { stations as demoStations } from '../stations.mjs';
import { assignedRanges, loadMapping } from './normalize.mjs';

export const connectionOptions = {
  host: { type: 'string' },
  ports: { type: 'string' },
  mapping: { type: 'string' },
  sprinthub: { type: 'string' },
};

const text = (v) =>
  typeof v === 'string' &&
  v.length > 0 &&
  v.trim() === v &&
  !/[\x00-\x1f\x7f]/.test(v);
const validPort = (port) =>
  Number.isInteger(port) && port >= 1 && port <= 65535;
function validHost(host) {
  if (!text(host)) return false;
  if (isIP(host)) return true;
  return (
    host.length <= 253 &&
    !/^[\d.]+$/.test(host) &&
    host
      .split('.')
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  );
}

// Never include JSON fragments in diagnostics: target.json contains station keys.
function readTarget(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error instanceof SyntaxError)
      throw new Error('JSON không hợp lệ trong tệp --sprinthub.');
    throw error;
  }
}

export function validateTarget(config) {
  if (!text(config?.raceId) || !routes(config).length)
    throw new Error('Cần raceId và ít nhất một thiết bị trong devices.');
  if (!text(config.baseUrl) || !URL.canParse(config.baseUrl))
    throw new Error('Địa chỉ baseUrl không hợp lệ.');
  const url = new URL(config.baseUrl);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== 'https:' &&
      !(
        url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      ))
  ) {
    throw new Error('Địa chỉ API cần HTTPS hoặc HTTP trên loopback.');
  }
  const boxes = new Set();
  const checkpoints = new Set();
  for (const [i, route] of (config.devices ?? []).entries()) {
    if (route?.sources || route?.stations)
      throw new Error('Dùng gates cho thảm dùng chung.');
    if (
      !text(route?.box) ||
      /[;/]/.test(route.box) ||
      !text(route.checkpoint) ||
      ['.', '..'].includes(route.checkpoint) ||
      !text(route.key)
    ) {
      throw new Error(
        'Kiểm tra box, checkpoint và key trong devices[' + i + '].',
      );
    }
    if (boxes.has(route.box)) throw new Error('Trùng mã hộp ' + route.box);
    if (checkpoints.has(route.checkpoint))
      throw new Error('Trùng checkpoint ' + route.checkpoint);
    boxes.add(route.box);
    checkpoints.add(route.checkpoint);
  }
  return url.href.replace(/\/$/, '');
}

function endpoints(target, options) {
  const devices =
    target &&
    routes(target).flatMap(
      (d) => d.sources?.map((s) => ({ ...s, checkpoint: d.box })) ?? [d],
    );
  if (
    target?.gates?.length ||
    devices?.some((d) => 'host' in d || 'port' in d)
  ) {
    if (options.host !== undefined || options.ports !== undefined)
      throw new Error(
        'Đã khai host và port theo hộp. Bỏ --host và --ports của demo.',
      );
    const seen = new Set();
    return devices.map(({ box, checkpoint, host, port }) => {
      if (!validHost(host) || !validPort(port))
        throw new Error(
          'Hộp ' + box + ' cần host và port TCP nguyên từ 1 đến 65535.',
        );
      const endpoint = host.toLowerCase() + ':' + port;
      if (seen.has(endpoint)) throw new Error('Trùng địa chỉ TCP ' + endpoint);
      seen.add(endpoint);
      return { id: checkpoint, boxId: box, host, port };
    });
  }

  // Older T08–T10 callers select the three emulator ports in station order.
  if (
    devices &&
    (devices.length !== demoStations.length ||
      !demoStations.every((s) => devices.some((d) => d.box === s.boxId)))
  ) {
    throw new Error(
      'Cần host và port cho từng hộp ngoài cấu hình ba trạm demo.',
    );
  }
  const host = options.host ?? '127.0.0.1';
  const ports = (options.ports ?? '3601,3602,3603').split(',').map(Number);
  if (
    !validHost(host) ||
    ports.length !== demoStations.length ||
    !ports.every(validPort)
  )
    throw new Error(
      'Kiểm tra --host và ba cổng --ports theo thứ tự START, CP1, FINISH.',
    );
  return demoStations.map(({ id, boxId }, i) => ({
    id,
    boxId,
    host,
    port: ports[i],
  }));
}

export function loadBridgeConfig(options) {
  const target =
    options.sprinthub === undefined ? null : readTarget(options.sprinthub);
  if (options.sprinthub !== undefined) validateTarget(target);
  const devices = endpoints(target, options);
  if ((target?.devices?.[0]?.host || target?.gates?.length) && !options.mapping)
    throw new Error('Cần --mapping riêng khi khai báo địa chỉ từng hộp.');
  let mapping;
  try {
    mapping = loadMapping(options.mapping);
  } catch (error) {
    if (error instanceof SyntaxError)
      throw new Error('JSON không hợp lệ trong tệp --mapping.');
    throw error;
  }
  if (target) configureCourses(mapping, target);
  const race = target?.raceId ?? 'DEMO';
  for (const device of devices) {
    const route = target?.devices?.find((d) => d.box === device.boxId);
    const checkpoint = route?.checkpoint ?? device.id;
    device.ranges = assignedRanges(mapping, device.boxId, race, checkpoint);
    if (target && !device.ranges.length) {
      throw new Error(
        'Thiếu ánh xạ trong --mapping cho hộp ' +
          device.boxId +
          ', giải ' +
          race +
          ', trạm ' +
          checkpoint +
          '.',
      );
    }
  }
  return { target, devices, mapping };
}
