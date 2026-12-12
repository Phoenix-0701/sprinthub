import { once } from 'node:events';
import { createConnection } from 'node:net';
import { isUtf8 } from 'node:buffer';

const crlf = Buffer.from('\r\n');
const maxLineBytes = 8192;

// Consume a byte stream. A packet can end at CR or contain several complete records.
export async function* decoderLines(chunks, limit = () => maxLineBytes) {
  let tail = Buffer.alloc(0);
  for await (const chunk of chunks) {
    const bytes = tail.length ? Buffer.concat([tail, chunk]) : chunk;
    let start = 0;
    let end;
    while ((end = bytes.indexOf(crlf, start)) >= 0) {
      const line = bytes.subarray(start, end);
      if (line.length > limit() || line.includes(10) || line.includes(13) || !isUtf8(line)) {
        throw new Error('Dòng TCP không hợp lệ.');
      }
      yield line.toString('utf8');
      start = end + crlf.length;
    }
    tail = bytes.subarray(start);
    if (tail.length > limit() + 1) throw new Error('Dòng TCP quá dài.');
  }
  if (tail.length) throw new Error('Mất kết nối giữa dòng TCP.');
}

export async function connectDecoder({ host, port, signal, timeoutMs = 3000 }) {
  const socket = createConnection({ host, port, signal });
  function deadline() {
    return setTimeout(() => socket.destroy(new Error('Hết thời gian chờ TCP.')), timeoutMs);
  }
  const connecting = deadline();
  try {
    await once(socket, 'connect');
  } catch (error) {
    socket.destroy();
    throw error;
  } finally {
    clearTimeout(connecting);
  }
  let lineLimit = maxLineBytes;
  const lines = decoderLines(socket, () => lineLimit);
  // An idle socket may fail between polls, before the next iterator read.
  socket.on('error', () => {});
  async function nextLine() {
    const next = await lines.next();
    if (next.done) throw new Error('Decoder ngắt kết nối trước khi kết thúc phản hồi.');
    return next.value;
  }

  // Callers issue one command at a time on this connection.
  async function request(command, maxRows, expectedHeader) {
    const timer = deadline();
    try {
      if (socket.destroyed) throw new Error('Kết nối TCP đã đóng.');
      lineLimit = command === 'LISTFILES' ? 1024 * 1024 : maxLineBytes;
      socket.write(command + '\r\n');
      let first = await nextLine();
      if (expectedHeader !== undefined) {
        if (first !== expectedHeader) throw new Error('Sai tiêu đề đọc tệp: ' + first);
        first = await nextLine();
      }
      if (maxRows === undefined) return first;
      if (/^ONLY \d+$/.test(first)) throw new Error(command + ' nhận ' + first + '. Kiểm tra lại tệp.');
      const rows = [];
      let line = first;
      while (line !== '') {
        if (rows.length >= maxRows) throw new Error('Decoder trả thừa passing.');
        rows.push(line);
        line = await nextLine();
      }
      return rows;
    } catch (error) {
      socket.destroy();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  return { request, close: () => socket.destroy() };
}
