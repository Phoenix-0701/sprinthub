import { relativeDestination, visitPlan } from './routes.mjs';

// A corrected split must still map to the pinned checkpoint and add exactly
// one mark. Never shift a later lap or rewrite a previously acknowledged row.
function markVisit(ledger, row, p, stamp, restore) {
  const { db, mapping } = ledger;
  const marks = () =>
    db
      .prepare(
        'SELECT count(*) AS n FROM bridge_lap_marks WHERE race=? AND gate=? AND chip=?',
      )
      .get(p.race, p.relativeGate, p.chip).n;
  const before = marks();
  if (
    (restore && before !== 0) ||
    db
      .prepare(
        `SELECT 1 FROM sprinthub_assigned_outbox q
    JOIN sprinthub_deliveries d ON q.id=d.id WHERE d.id<>? AND d.box=? AND d.state='PENDING'
    AND json_extract(q.payload,'$.chip')=? AND json_extract(q.payload,'$.station')<>? LIMIT 1`,
      )
      .get(row.id, row.box, p.chip, row.box)
  )
    throw new Error(
      'Đã có vòng hoặc một lượt khác đang gửi. Cần đối chiếu lộ trình.',
    );
  const point = relativeDestination(mapping, p, db, stamp);
  if (point !== p.station || marks() !== before + 1)
    throw new Error('Giờ xác minh không khớp vòng và trạm đã lưu.');
}

// A local review records an operator's evidence reference. It cannot grant
// an official time or edit the backend. A retry goes through API-62 again.
export function reviewPassing(
  ledger,
  id,
  { decision, reviewer, reason, evidence, correctedAt },
) {
  if (
    ![reviewer, reason, evidence].every(
      (s) => typeof s === 'string' && s.trim(),
    )
  )
    throw new Error('Thiếu người duyệt, lý do hoặc tham chiếu minh chứng.');
  const { db } = ledger;
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db
      .prepare(
        `SELECT d.*, q.payload FROM sprinthub_deliveries d
      JOIN sprinthub_assigned_outbox q ON d.id=q.id AND d.box=q.route_box WHERE d.id=?`,
      )
      .get(id);
    const p = JSON.parse(row?.payload ?? 'null');
    const ack = JSON.parse(row?.receipt ?? 'null');
    const restore = decision === 'RESTORED_START';
    const retry = decision === 'RETRY';
    const recoverable = ['CHIP_NOT_ASSIGNED', 'RUNNER_NOT_ELIGIBLE'].includes(
      row?.issue,
    );
    // An old missing route is not permission to discard arbitrary mismatches.
    // Only allow an explicit, evidenced disposition for the original gate/tag.
    const originalGate =
      row?.state === 'REJECTED' &&
      p?.relativeGate === row.box &&
      p.station === row.box &&
      ['MISSING_LAP_PLAN', 'ROUTE_MAPPING_MISMATCH'].includes(row.issue) &&
      !!db
        .prepare(
          `SELECT 1 FROM sprinthub_routes r JOIN sprinthub_tag_history h ON h.race=r.race
 WHERE r.box=? AND r.race=? AND h.chip=? AND h.code=? AND h.bib_set=?`,
        )
        .get(
          row.box,
          p.race,
          p.chip,
          p.source?.code ?? '',
          p.source?.bibSet === '0' ? '' : (p.source?.bibSet ?? ''),
        );
    const restoredRoute = originalGate && !!visitPlan(ledger.mapping, p);
    const rejected =
      row?.state === 'REJECTED' &&
      ((originalGate &&
        (decision === 'OUTSIDE_RACE' || (retry && restoredRoute))) ||
        recoverable ||
        ['READ_IN_FUTURE', 'INVALID_READ'].includes(row.issue));
    const early =
      row?.state === 'ACKED' &&
      p?.relativeGate &&
      (['PRESTART_EVIDENCE', 'START_CLOCK_REVIEW'].includes(ack?.code) ||
        (ack?.code === 'ALREADY_RECORDED' && ack.evidenceOnly === true));
    if (
      !p ||
      p.id !== id ||
      !(restore
        ? early
        : rejected &&
          (retry
            ? recoverable || restoredRoute
            : ['CORRECTED', 'OUTSIDE_RACE'].includes(decision)))
    )
      throw new Error(
        'Quyết định không phù hợp với trạng thái hoặc mã lỗi của lượt.',
      );
    if (correctedAt !== undefined && decision !== 'CORRECTED')
      throw new Error('Chỉ CORRECTED được khai giờ đã xác minh.');
    if (
      decision === 'CORRECTED' &&
      (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(correctedAt) ||
        !Number.isFinite(Date.parse(correctedAt)) ||
        new Date(correctedAt).toISOString() !== correctedAt ||
        Date.parse(correctedAt) > Date.now())
    )
      throw new Error(
        'Cần giờ đã xác minh theo UTC đến mili giây, không nằm trong tương lai.',
      );
    if (p.relativeGate && (decision === 'CORRECTED' || restore))
      markVisit(ledger, row, p, correctedAt ?? p.passedAt, restore);
    const receipt = {
      decision,
      reviewer: reviewer.trim(),
      reason: reason.trim(),
      evidence: evidence.trim(),
      priorIssue: row.issue ?? ack.code,
      decidedAt: new Date().toISOString(),
      correctedAt: correctedAt ?? null,
    };
    db.prepare(
      `INSERT INTO sprinthub_review_history
      (id,attempt,decision,reviewer,reason,evidence,prior_issue,decided_at,corrected_at)
      VALUES(?,?,?,?,?,?,?,?,?)`,
    ).run(
      id,
      row.attempts,
      decision,
      receipt.reviewer,
      receipt.reason,
      receipt.evidence,
      receipt.priorIssue,
      receipt.decidedAt,
      receipt.correctedAt,
    );
    if (retry)
      db.prepare(
        "UPDATE sprinthub_deliveries SET state='PENDING',due=0,issue=NULL WHERE id=?",
      ).run(id);
    else if (!restore)
      db.prepare(
        "UPDATE sprinthub_deliveries SET state='EXCLUDED',receipt=? WHERE id=?",
      ).run(JSON.stringify(receipt), id);
    ledger.clearProof(row.box);
    db.exec('COMMIT');
    return receipt;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
