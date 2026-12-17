import { parentPort, workerData } from 'node:worker_threads';
import { Unzip, UnzipInflate, zipSync, unzipSync } from 'fflate';
import Excel from 'exceljs';

// Never pass unchecked bytes to ExcelJS. Bound actual streamed output and
// rebuild a canonical workbook so the two ZIP readers see the same files.
function workbookBytes(input: Uint8Array) {
  const max = 12 * 1024 * 1024;
  let actual = 0,
    declared = 0,
    pending = 0;
  const files: Record<string, Uint8Array> = Object.create(null);
  const names = new Map<string, number>();
  unzipSync(input, {
    filter(entry) {
      declared += entry.originalSize;
      if (
        names.size >= 500 ||
        declared > max ||
        names.has(entry.name) ||
        /(^|\/)\.\.(\/|$)|^\/|\\/.test(entry.name)
      )
        throw Error();
      names.set(entry.name, entry.originalSize);
      return false;
    },
  });
  const stream = new Unzip((file) => {
    const expected = names.get(file.name);
    if (expected === undefined || ![0, 8].includes(file.compression))
      throw Error();
    names.delete(file.name);
    pending++;
    const chunks: Uint8Array[] = [];
    let size = 0;
    file.ondata = (error, chunk, final) => {
      if (error) throw error;
      actual += chunk.length;
      size += chunk.length;
      if (actual > max || size > expected) throw Error();
      chunks.push(chunk);
      if (final) {
        if (size !== expected) throw Error();
        if (!file.name.endsWith('/')) files[file.name] = Buffer.concat(chunks);
        pending--;
      }
    };
    file.start();
  });
  stream.register(UnzipInflate);
  for (let i = 0; i < input.length; i += 4096)
    stream.push(input.subarray(i, i + 4096), i + 4096 >= input.length);
  if (
    pending ||
    names.size ||
    !files['xl/workbook.xml'] ||
    !files['[Content_Types].xml']
  )
    throw Error();
  return Uint8Array.from(zipSync(files, { level: 0 })).buffer;
}
class InvalidRoster extends Error {}
async function parse() {
  const wb = new Excel.Workbook();
  await wb.xlsx.load(workbookBytes(workerData.input));
  const sheet = wb.worksheets[0],
    allowed = [
      'email',
      'coAo',
      'nhomThiDau',
      'tenGiamHo',
      'sdtGiamHo',
      'quanHeGiamHo',
    ];
  if (
    !sheet ||
    wb.worksheets.length !== 1 ||
    sheet.rowCount < 2 ||
    sheet.rowCount > 51 ||
    sheet.columnCount > allowed.length
  )
    throw new InvalidRoster('Cần một sheet và 1–50 dòng VĐV.');
  const keys = Array.from({ length: sheet.columnCount }, (_, i) =>
    sheet
      .getRow(1)
      .getCell(i + 1)
      .text.trim(),
  );
  if (
    !keys.includes('email') ||
    !keys.includes('coAo') ||
    keys.some((k) => !allowed.includes(k)) ||
    new Set(keys).size !== keys.length
  )
    throw new InvalidRoster('Sai tiêu đề cột Excel.');
  const rows: Record<string, string>[] = [];
  for (let n = 2; n <= sheet.rowCount; n++) {
    const data: Record<string, string> = {};
    keys.forEach((k, i) => {
      const v = sheet.getRow(n).getCell(i + 1).value;
      if (v === null || v === undefined || v === '') return;
      if (typeof v !== 'string')
        throw new InvalidRoster('Dòng ' + n + ': dùng ô văn bản cho ' + k);
      data[k] = v.trim();
    });
    if (!Object.keys(data).length) continue;
    data.email = data.email?.toLowerCase();
    if (data.email && workerData.ownEmail && data.email !== workerData.ownEmail)
      return { forbidden: true };
    rows.push(data);
  }
  if (!rows.length || new Set(rows.map((r) => r.email)).size !== rows.length)
    throw new InvalidRoster('Danh sách rỗng hoặc email bị trùng.');
  return { rows };
}

parse()
  .then((result) => parentPort!.postMessage(result))
  .catch((e) =>
    parentPort!.postMessage({
      error:
        e instanceof InvalidRoster
          ? e.message
          : 'Excel hỏng hoặc vượt giới hạn giải nén 12 MiB, 500 mục.',
    }),
  );
