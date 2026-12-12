const $ = (id) => document.getElementById(id);
const stationList = ['START', 'CP1', 'FINISH'];
const storedStation = new URLSearchParams(location.search).get('station');
let selected = stationList.includes(storedStation) ? storedStation : 'START';
let devices = [];
let history = { items: [], next: null };
let pages = [null];
let pinned = null;
let online = false;
let busy = false;
let loading = false;
let revision = 0;
let tableVersion = '';
const cards = new Map();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

for (const id of stationList) {
  const card = el('button', 'station');
  card.type = 'button';
  card.setAttribute('aria-label', 'Chọn thảm ' + id);
  const top = el('span', 'station-top');
  const title = el('span');
  const description = el('span', 'station-desc');
  title.append(el('span', 'station-name', id), description);
  const badge = el('span', 'badge');
  const mode = el('span', '', '—');
  badge.append(el('i'), mode);
  top.append(title, badge);
  const foot = el('span', 'station-foot');
  const box = el('span', '', '—');
  const count = el('strong', '', '—');
  foot.append(box, count);
  card.append(top, foot);
  cards.set(id, { card, description, badge, mode, box, count });
  $('stations').append(card);
  card.addEventListener('click', () => {
    if (selected === id || busy) return;
    selected = id;
    const url = new URL(location.href);
    url.searchParams.set('station', id);
    window.history.replaceState(null, '', url);
    feedback('');
    changePage([null]);
  });
}

async function request(path, body) {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? ('HTTP ' + res.status));
  return data;
}

function feedback(message, error = false) {
  $('feedback').textContent = message;
  $('feedback').classList.toggle('error', error);
}

function changePage(nextPages) {
  pages = nextPages;
  history = { items: [], next: null };
  pinned = null;
  tableVersion = '';
  void refresh();
}

function historyPath(id) {
  const cursor = pages.at(-1);
  const query = cursor ? '?' + new URLSearchParams(cursor) : '';
  return '/api/stations/' + id + '/history' + query;
}

async function refresh() {
  const ticket = ++revision;
  loading = true;
  draw();
  try {
    const [stations, entries] = await Promise.all([request('/api/stations'), request(historyPath(selected))]);
    if (ticket !== revision) return;
    devices = stations;
    history = entries;
    online = true;
    $('network-error').hidden = true;
  } catch {
    if (ticket !== revision) return;
    online = false;
    $('network-error').textContent = 'Mất kết nối với bàn điều khiển. Dữ liệu đang hiển thị là lần đọc gần nhất.';
    $('network-error').hidden = false;
  } finally {
    if (ticket === revision) {
      loading = false;
      draw();
    }
  }
}

function draw() {
  const device = devices.find((item) => item.id === selected);
  for (const [id, view] of cards) {
    view.card.setAttribute('aria-pressed', String(selected === id));
    view.card.disabled = busy;
    const item = devices.find((entry) => entry.id === id);
    if (!item) continue;
    view.description.textContent = item.name;
    view.badge.classList.toggle('recording', item.mode === 'OPERATION');
    view.mode.textContent = item.mode;
    view.box.textContent = item.boxId + (item.lanConnected === false ? ' · LAN ngắt' : '');
    view.count.textContent = item.count + ' lượt';
    view.count.title = 'Lượt trong tệp ' + item.file;
  }
  const connection = online ? 'Web đã kết nối' : loading ? 'Đang kết nối' : 'Mất kết nối';
  if ($('link-status').textContent !== connection) $('link-status').textContent = connection;
  $('led').className = online ? 'ok' : 'off';
  $('control-station').textContent = selected;
  $('control-id').textContent = device?.boxId ?? '';
  $('mode-controls').disabled = !online || busy || !device;
  $('relative-clock').checked = Boolean(device?.relativeClock);
  $('relative-clock').disabled = !online || busy || device?.mode !== 'TEST';
  $('scan').disabled = !online || busy || !device;
  $('mode-test').setAttribute('aria-pressed', String(device?.mode === 'TEST'));
  $('mode-operation').setAttribute('aria-pressed', String(device?.mode === 'OPERATION'));
  $('mode-hint').textContent = !device ? '' : device.mode === 'TEST'
    ? 'TEST chỉ phát hiện thẻ. Chuyển sang OPERATION để lưu lượt.'
    : 'Đang ghi lượt qua thảm vào tệp ' + device.file + '.';
  $('lan-controls').hidden = selected !== 'CP1';
  $('toggle-lan').disabled = !online || busy || !device;
  $('toggle-lan').textContent = device?.lanConnected === false ? 'Nối lại LAN CP1' : 'Ngắt LAN CP1';
  $('lan-status').textContent = device ? (device.lanConnected ? 'LAN đang mở' : 'LAN đã ngắt') : '';
  $('new-file').disabled = !online || busy || device?.mode !== 'OPERATION';
  $('scan').textContent = device?.mode === 'OPERATION' ? 'Ghi lượt qua thảm' : 'Thử thẻ';
  $('wire-endpoint').textContent = device ? 'TCP · 127.0.0.1:' + device.port : 'TCP · —';
  $('history-label').textContent = selected + (device ? ' · Tệp hiện hành ' + device.file : '');
  $('page-label').textContent = 'Trang ' + pages.length;
  $('prev').disabled = busy || !online || pages.length < 2;
  $('next').disabled = busy || !online || !history.next;
  const chosen = history.items.find((row) => pinned === row.file + '/' + row.number) ?? history.items[0];
  $('wire-label').textContent = chosen ? 'TỆP ' + chosen.file + ' / LƯỢT ' + chosen.number : 'DỮ LIỆU DECODER';
  $('raw-record').textContent = chosen?.raw ?? (loading && !device ? 'Đang đọc dữ liệu…' : 'Chưa có bản ghi tại ' + selected + '.');
  $('wire-eol').textContent = chosen ? 'CRLF' : '';
  const delivery = chosen?.delivery;
  $('delivery-info').hidden = !delivery;
  if (delivery) {
    const p = delivery.payload;
    const info = [delivery.id, p && [p.race, p.station, p.chip].join(' / '), p?.passedAt,
      'Đầu nhận thử: ' + deliveryLabels[delivery.state], 'Số lần gửi ' + delivery.attempts, delivery.issue,
      delivery.acked_at && ('ACK ' + delivery.acked_at)];
    if (chosen.sprintHub) {
      const h = chosen.sprintHub;
      info.push('SprintHub: ' + deliveryLabels[h.state], 'seqNo ' + h.seq, h.issue, h.receipt?.code, h.acked_at);
    }
    $('delivery-info').textContent = info.filter(Boolean).join(' · ');
  }
  const version = JSON.stringify([selected, history.items, chosen?.file, chosen?.number]);
  if (version !== tableVersion) {
    tableVersion = version;
    const frag = document.createDocumentFragment();
    for (const row of history.items) {
      const tr = el('tr', row === chosen ? 'selected' : '');
      const deviceStamp = row.date + ' ' + row.time;
      const receipt = row.receivedAt ? receiptClock.format(new Date(row.receivedAt)).replace(',', '.') : receiptLabels[row.receiptStatus];
      for (const text of [row.file + ' / ' + row.number, row.code, deviceStamp, receipt, deliveryLabels[row.delivery?.state] ?? '—', deliveryLabels[row.sprintHub?.state] ?? '—']) {
        tr.append(el('td', '', text));
      }
      const cell = el('td');
      const inspect = el('button', 'inspect', 'Xem TCP');
      inspect.type = 'button';
      inspect.setAttribute('aria-label', 'Xem bản ghi TCP tệp ' + row.file + ' lượt ' + row.number);
      inspect.addEventListener('click', () => { pinned = row.file + '/' + row.number; draw(); });
      cell.append(inspect);
      tr.append(cell);
      frag.append(tr);
    }
    $('rows').replaceChildren(frag);
  }
  $('empty').hidden = history.items.length > 0;
  $('empty').textContent = loading && !device ? 'Đang đọc lịch sử…' : 'Chưa có lượt ghi tại ' + selected + '.';
}

async function mutate(action, body) {
  if (busy || !online) return;
  busy = true;
  ++revision;
  feedback('');
  draw();
  try {
    const result = await request('/api/stations/' + selected + '/' + action, body);
    if (action === 'scans') {
      if (result.number !== null) {
        pages = [null];
        pinned = result.station.file + '/' + result.number;
        feedback('Đã ghi BIB ' + result.code + ' tại ' + selected + ' · lượt ' + result.number + '.');
      } else {
        feedback('Đã phát hiện BIB ' + result.code + ' tại ' + selected + ' trong TEST. Số lượt ghi giữ nguyên.');
      }
    } else if (action === 'clock') {
      feedback(result.relativeClock ? 'Đã chọn đồng hồ tương đối.' : 'Đã chọn ngày giờ trên máy demo.');
    } else if (action === 'lan') {
      feedback(result.lanConnected ? 'Đã nối LAN CP1. Bridge có thể đọc bù.' : 'Đã ngắt LAN CP1. Thảm vẫn ghi ở OPERATION.');
    } else if (action === 'new-file') {
      pages = [null];
      pinned = null;
      feedback('Đã mở tệp ' + result.file + ' tại ' + selected + '.');
    } else {
      feedback(selected + ' đã chuyển sang ' + result.mode + '.');
    }
  } catch (error) {
    feedback(error.message || 'Chưa xác nhận được thao tác. Hãy kiểm tra lịch sử.', true);
  } finally {
    await refresh();
    busy = false;
    draw();
  }
}

for (const [id, mode] of [['mode-test', 'TEST'], ['mode-operation', 'OPERATION']]) {
  $(id).addEventListener('click', () => {
    if (devices.find((item) => item.id === selected)?.mode !== mode) void mutate('mode', { mode });
  });
}
$('relative-clock').addEventListener('change', () => { void mutate('clock', { relative: $('relative-clock').checked }); });
$('toggle-lan').addEventListener('click', () => {
  const device = devices.find((item) => item.id === selected);
  if (device?.id === 'CP1') void mutate('lan', { connected: !device.lanConnected });
});
$('new-file').addEventListener('click', () => {
  const device = devices.find((item) => item.id === selected);
  if (device?.mode === 'OPERATION') void mutate('new-file', { currentFile: device.file });
});
$('scan-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = $('bib').value.trim();
  if (code) void mutate('scans', { code, eventId: $('bib-set').value.trim() });
});
$('prev').addEventListener('click', () => { if (pages.length > 1) changePage(pages.slice(0, -1)); });
$('next').addEventListener('click', () => { if (history.next) changePage([...pages, history.next]); });

const receiptClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3, hourCycle: 'h23',
});
const deliveryLabels = { BLOCKED: 'Chờ xử lý', PENDING: 'Chờ gửi', SENDING: 'Chờ ACK',
  ACKED: 'Đã xác nhận', REJECTED: 'Bị từ chối' };
const receiptLabels = {
  PENDING: 'Chờ bridge', NOT_CREATED: 'Chưa có kho bridge', UNAVAILABLE: 'Kho bridge chưa đọc được',
  CONFLICT: 'Khác bản gốc',
};
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', timeStyle: 'medium', hour12: false });
function tick() { $('clock').textContent = clock.format(new Date()); }
tick();
setInterval(tick, 1000);
setInterval(() => { if (!busy && !loading && !document.hidden) void refresh(); }, 2500);
document.addEventListener('visibilitychange', () => { if (!busy && !document.hidden) void refresh(); });
void refresh();
