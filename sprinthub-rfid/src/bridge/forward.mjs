import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export async function forwardBatch(outbox, port, { signal, timeoutMs = 2500, limit = 32, cutoff = Date.now() } = {}) {
  let claimed = 0, acked = 0, failed = 0;
  while (claimed < limit && !signal?.aborted) {
    const row = outbox.claim(cutoff, Date.now() + timeoutMs + 5000);
    if (!row) break;
    claimed++;
    let permanent = false;
    try {
      const timeout = AbortSignal.timeout(timeoutMs);
      const response = await fetch('http://127.0.0.1:' + port + '/passings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: row.payload,
        redirect: 'error', signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      });
      if (!response.ok) {
        permanent = response.status === 409 || response.status === 422;
        await response.body?.cancel();
        throw new Error('Đầu nhận trả HTTP ' + response.status);
      }
      const ack = await response.json();
      const digest = createHash('sha256').update(row.payload).digest('hex');
      if (ack?.status !== 'ACK' || ack.id !== row.id || ack.digest !== digest ||
          typeof ack.storedAt !== 'string' || !Number.isFinite(Date.parse(ack.storedAt))) {
        throw new Error('ACK sai mã lượt, nội dung hoặc thời điểm lưu.');
      }
      acked += Number(outbox.acknowledge(row, ack));
    } catch (error) {
      const backoff = Math.min(30000, 1000 * 2 ** Math.min(5, row.attempts - 1));
      failed += Number(outbox.failed(row, error.message, Date.now() + backoff, permanent));
    }
  }
  return { claimed, acked, failed };
}

export async function runSender(outbox, port, signal, once) {
  const eligibleAtStart = Date.now();
  let allSucceeded = true;
  do {
    const { claimed, acked, failed } = await forwardBatch(outbox, port, { signal,
      cutoff: once ? eligibleAtStart : Date.now() });
    if (once && failed) allSucceeded = false;
    if (claimed) console.log('Đầu nhận thử | đã xác nhận ' + acked + ' | lỗi gửi ' + failed);
    if (once && claimed < 32) return allSucceeded;
    if (claimed < 32 && !signal.aborted) {
      try { await sleep(500, undefined, { signal }); }
      catch (error) { if (!signal.aborted) throw error; }
    }
  } while (!signal.aborted);
  return allSucceeded;
}
