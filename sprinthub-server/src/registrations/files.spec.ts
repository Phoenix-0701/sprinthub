import Excel from 'exceljs';
import { zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { roster } from './files.js';
const upload = (buffer: Buffer) => ({ originalname: 'runners.xlsx', buffer });
it('checks workbook size and structure, exact row limit, delegation per row', async () => {
  const wb = new Excel.Workbook();
  const sheet = wb.addWorksheet('VDV');
  sheet.addRow(['email', 'coAo']);
  for (let i = 0; i < 50; i++) sheet.addRow(['r' + i + '@test.invalid', 'M']);
  const file = upload(Buffer.from(await wb.xlsx.writeBuffer()));
  expect(await roster(file)).toHaveLength(50);
  await expect(roster(file, 'r0@test.invalid')).rejects.toMatchObject({
    status: 403,
  });
  sheet.addRow(['extra@test.invalid', 'M']);
  await expect(
    roster(upload(Buffer.from(await wb.xlsx.writeBuffer()))),
  ).rejects.toMatchObject({ status: 400 });
  await expect(roster(upload(Buffer.from('bad')))).rejects.toMatchObject({
    status: 400,
  });
  await expect(roster(upload(Buffer.alloc(2097153)))).rejects.toMatchObject({
    status: 413,
  });
  const large = zipSync({
    'xl/workbook.xml': new Uint8Array(12 * 1024 * 1024 + 1),
  });
  await expect(roster(upload(Buffer.from(large)))).rejects.toMatchObject({
    status: 400,
  });
}, 30000);
