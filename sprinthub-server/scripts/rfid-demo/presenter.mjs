import { appendFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline/promises';

const prompts = {
  ready: 'Mở web thảm và giới thiệu ba trạm. Nhấn Enter để BTC xuất phát.',
  missing: 'Xem CP1 trên web và bằng chứng của B. Nhấn Enter để nối lại LAN.',
  recovered:
    'Đối chiếu giờ thảm và giờ nhận. Nhấn Enter để đóng cự ly và công bố.',
  published: 'Xem hai bảng hạng công khai. Nhấn Enter để kết thúc phiên.',
};
const titles = {
  ready: 'Trước giờ súng',
  missing: 'B đã về đích khi CP1 còn mất LAN',
  recovered: 'Đã đọc bù CP1',
  published: 'Kết quả đã công bố',
};
const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (ch) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        ch
      ],
  );
function section(stage, data) {
  if (stage === 'ready')
    return [
      'BIB A = ' + data.bibs[0] + ' · BIB B = ' + data.bibs[1],
      data.stations
        .map((p) => p.name + ' ' + (p.ready ? 'sẵn sàng' : 'chờ'))
        .join(' · '),
    ];
  if (stage === 'missing')
    return [
      'Dòng TCP gốc tại CP1',
      data.raw,
      'Bridge chưa nhận lượt CP1 của B. API-67 có ' +
        data.backendReads +
        ' lượt của B.',
      'API-66: ' + data.status + ' / ' + data.flags.join(', '),
      'BIB có hạng ở API-65: ' + data.rankedBibs.join(', '),
    ];
  if (stage === 'recovered')
    return [
      'Mã lượt ' + data.code,
      'B qua CP1 lúc ' + data.passedAt,
      'B về đích lúc ' + data.finishAt,
      'SprintHub nhận CP1 lúc ' + data.receivedAt,
      'API-65: ' +
        data.finished +
        ' FINISHED. Thứ tự BIB theo Gun: ' +
        data.overall.join(', ') +
        ' · theo Chip: ' +
        data.age.join(', '),
    ];
  return [
    'Giờ súng ' + data.gunAt,
    'Đóng cự ly ' + data.closedAt,
    'API-67: ' + data.reads + ' lượt gốc, ' + data.valid + ' mốc chính thức.',
    data.stations
      .map(
        (s) =>
          s.name + ' ACK ' + s.ack + ' / ' + (s.synced ? 'đã đối soát' : 'chờ'),
      )
      .join(' · '),
    'Phiên bản kết quả ' + data.version,
  ];
}
const tableTitle = (t) =>
  t.rankingType === 'OVERALL_GUN'
    ? 'Chung cuộc nam · Gun Time'
    : 'Nam 18–39 · Chip Time';
function html(race, engine, stages) {
  const parts = stages.map(
    ({ stage, data, lines }) =>
      '<section><h2>' +
      escape(titles[stage]) +
      '</h2>' +
      lines
        .map((line) =>
          stage === 'missing' && line === data.raw
            ? '<pre>' + escape(line) + '</pre>'
            : '<p>' + escape(line) + '</p>',
        )
        .join('') +
      (data.tables ?? [])
        .map(
          (t) =>
            '<h3>' +
            tableTitle(t) +
            '</h3><table><thead><tr><th>Hạng</th><th>BIB</th><th>Gun (s)</th><th>Chip (s)</th></tr></thead><tbody>' +
            t.rows
              .map(
                (r) =>
                  '<tr>' +
                  [r.rank, r.bib, r.gun, r.chip]
                    .map((v) => '<td>' + escape(v) + '</td>')
                    .join('') +
                  '</tr>',
              )
              .join('') +
            '</tbody></table>',
        )
        .join('') +
      '</section>',
  );
  return (
    '<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SprintHub · Demo RFID 5K</title><style>body{font:17px/1.45 system-ui,sans-serif;color:#15263c;background:#f5f7f9;max-width:900px;margin:32px auto;padding:0 20px}h1,h2,h3{line-height:1.2}h1{font-size:30px}h2{color:#10584f;font-size:23px}h3{font-size:18px}section{background:white;padding:12px 24px;margin:18px 0;border-left:4px solid #167668}p{margin:7px 0;overflow-wrap:anywhere}pre{padding:12px;background:#192a42;color:white;white-space:pre-wrap;overflow-wrap:anywhere}table{border-collapse:collapse;width:100%;max-width:590px}th,td{padding:7px;text-align:left;border-bottom:1px solid #cfd8da}th{background:#e7f4f0}@media print{section{break-inside:avoid}}</style><main><h1>SprintHub · Demo RFID 5K</h1><p>' +
    escape(engine) +
    ' · Giải ' +
    escape(race) +
    '</p>' +
    parts.reverse().join('') +
    '</main></html>'
  );
}
export function presenter({ directory, engine, race, automatic, controller }) {
  const stages = [];
  const keyboard = automatic
    ? null
    : createInterface({ input: process.stdin, output: process.stdout });
  keyboard?.on('SIGINT', () => controller.abort());
  const abortOnClose = () => controller.abort();
  keyboard?.once('close', abortOnClose);
  const offline = join(directory, 'ket-qua.html');
  const transcript = join(directory, 'transcript.md');
  return {
    directory,
    signal: controller.signal,
    close() {
      keyboard?.off('close', abortOnClose);
      keyboard?.close();
    },
    async report(stage, data) {
      controller.signal.throwIfAborted();
      const lines = section(stage, data);
      if (!stages.length) {
        await writeFile(
          transcript,
          '# SprintHub · Tổng duyệt RFID\n\nGiải ' +
            race +
            ' · ' +
            engine +
            '\n',
          { flag: 'wx' },
        );
        console.log(
          'Thảm CP1: ' +
            data.room +
            '/?station=CP1\nBằng chứng trình chiếu (F5 sau mỗi bước): ' +
            pathToFileURL(offline).href,
        );
      }
      stages.push({ stage, data, lines });
      const tableLines = (data.tables ?? []).flatMap((t) => [
        tableTitle(t),
        ...t.rows.map(
          (r) =>
            'Hạng ' +
            r.rank +
            ' · BIB ' +
            r.bib +
            ' · Gun ' +
            r.gun +
            ' s · Chip ' +
            r.chip +
            ' s',
        ),
      ]);
      await appendFile(
        transcript,
        '\n## ' +
          titles[stage] +
          ' · ' +
          new Date().toISOString() +
          '\n\n' +
          [...lines, ...tableLines].join('\n\n') +
          '\n',
      );
      await writeFile(offline, html(race, engine, stages), 'utf8');
      console.log(
        '\n' + titles[stage] + '\n' + [...lines, ...tableLines].join('\n'),
      );
      if (data.tables)
        for (const t of data.tables) console.log(tableTitle(t) + ': ' + t.url);
      if (keyboard)
        await keyboard.question(prompts[stage] + ' ', {
          signal: controller.signal,
        });
      if (stage === 'published')
        await appendFile(
          transcript,
          '\nKết thúc trình chiếu · ' + new Date().toISOString() + '\n',
        );
    },
  };
}
