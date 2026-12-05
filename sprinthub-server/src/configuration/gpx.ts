import { BadRequestException } from '@nestjs/common';
import { SaxesParser } from 'saxes';
export function routeFile(file?: { originalname: string; buffer: Buffer }) {
  if (!file?.originalname.toLowerCase().endsWith('.gpx') || !file.buffer.length)
    throw new BadRequestException('Cần tệp GPX.');
  try {
    const parser = new SaxesParser({ xmlns: true });
    let depth = 0,
      points = 0;
    parser.on('doctype', () => {
      throw Error();
    });
    parser.on('opentag', (t) => {
      if (!depth++ && t.local !== 'gpx') throw Error();
      if (t.local === 'trkpt' || t.local === 'rtept') {
        const lat = t.attributes.lat?.value,
          lon = t.attributes.lon?.value;
        if (
          !lat?.trim() ||
          !lon?.trim() ||
          !Number.isFinite(Number(lat)) ||
          !Number.isFinite(Number(lon)) ||
          Math.abs(+lat) > 90 ||
          Math.abs(+lon) > 180
        )
          throw Error();
        points++;
      }
    });
    parser.on('closetag', () => {
      depth--;
    });
    parser
      .write(new TextDecoder('utf-8', { fatal: true }).decode(file.buffer))
      .close();
    if (points < 2) throw Error();
  } catch {
    throw new BadRequestException(
      'GPX cần XML hợp lệ và ít nhất hai điểm tuyến có tọa độ hợp lệ.',
    );
  }
  return 'data:application/gpx+xml;base64,' + file.buffer.toString('base64');
}
