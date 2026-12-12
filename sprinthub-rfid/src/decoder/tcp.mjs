import { createServer } from 'node:net';

const crlf = '\r\n';
const version = '2.9';
const maxCommandLength = 256;

function reply(line, decoder) {
  switch (line) {
    case 'GETPROTOCOL':
      return 'GETPROTOCOL;2.9;2.9;2.9' + crlf;
    case 'GETCONFIG;GENERAL;BOXNAME':
      return ['GETCONFIG', 'GENERAL', 'BOXNAME', decoder.boxId, decoder.boxId].join(';') + crlf;
    case 'GETTIME':
      return ['GETTIME', ...decoder.timingClockFields].join(';') + crlf;
    case 'GETSYSTIME':
      return ['GETSYSTIME', ...decoder.clockFields, '+07:00'].join(';') + crlf;
    case 'GETSTATUS':
      return ['GETSTATUS', ...decoder.statusFields].join(';') + crlf;
    case 'GETMODE':
      return 'GETMODE;' + decoder.mode + crlf;
    case 'STARTOPERATION':
      return decoder.start() + crlf;
    case 'STOPOPERATION':
      return decoder.stop() + crlf;
    case 'NEWFILE':
      return decoder.newFile() + crlf;
    case 'LISTFILES':
      return decoder.listFiles() + crlf;
    case 'PASSINGS':
      return 'PASSINGS;' + decoder.count + ';' + decoder.fileNumber + crlf;
  }
  if (line.split(';', 1)[0] === 'SETPROTOCOL') {
    const requested = /^SETPROTOCOL;(\d+\.\d+)$/.exec(line);
    if (!requested) return 'SETPROTOCOL;ERROR;2.9;2.9' + crlf;
    const status = requested[1] === version ? version : 'UNKNOWN_VERSION';
    return 'SETPROTOCOL;' + status + ';2.9;2.9' + crlf;
  }
  if (line.startsWith('GETFILE;')) {
    const match = /^GETFILE;(\d+)(?:;(\d+)(?::(\d+))?)?$/.exec(line);
    if (!match) return 'GETFILE;ERROR' + crlf;
    const [file, first, count] = match.slice(1).map((n) => n === undefined ? undefined : Number(n));
    if ([file, first, count].some((n) => n !== undefined && (!Number.isSafeInteger(n) || n < 1))) {
      return 'GETFILE;ERROR' + crlf;
    }
    return decoder.getFile(file, first, count ?? 1);
  }
  const range = /^(\d+)(?::(\d+))?$/.exec(line);
  if (range) {
    const first = Number(range[1]);
    const count = Number(range[2] ?? 1);
    if (first > 0 && count > 0 && Number.isSafeInteger(first) && Number.isSafeInteger(count)) {
      return decoder.read(first, count);
    }
  }
  return 'ERROR' + crlf;
}

export function createDecoderServer(decoder, accept = () => true) {
  return createServer({ allowHalfOpen: true }, async (socket) => {
    if (!accept(socket)) {
      socket.destroy();
      return;
    }
    socket.setEncoding('utf8');
    let pending = '';
    try {
      for await (const chunk of socket) {
        pending += chunk;
        let end;
        while ((end = pending.indexOf(crlf)) !== -1) {
          if (socket.destroyed) return;
          if (end > maxCommandLength) throw new Error('Dòng lệnh quá dài.');
          const result = reply(pending.slice(0, end), decoder);
          pending = pending.slice(end + crlf.length);
          await new Promise((resolve, reject) => {
            socket.write(result, (error) => error ? reject(error) : resolve());
          });
        }
        if (pending.length > maxCommandLength + 1) throw new Error('Dòng lệnh quá dài.');
      }
      socket.end();
    } catch (error) {
      if (!socket.destroyed) socket.destroy();
      if (!['ECONNRESET', 'EPIPE', 'ERR_STREAM_PREMATURE_CLOSE'].includes(error.code)) {
        console.error(error.message);
      }
    }
  });
}
