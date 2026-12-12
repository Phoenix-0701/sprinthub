import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import { sprintHubDelivery } from '../bridge/sprinthub-ledger.mjs';
import { deliveryDetails } from '../bridge/outbox.mjs';

// The control room can inspect committed receipts, even after the bridge exits.
export function withReceipts(page, boxId, path) {
  let db;
  let status = 'NOT_CREATED';
  const receipts = new Map();
  if (page.items.length && existsSync(path)) {
    try {
      db = new DatabaseSync(path, { readOnly: true });
      db.exec('BEGIN');
      const select = db.prepare('SELECT raw_line, received_at FROM bridge_passings WHERE box_id = ? AND file_number = ? AND passing_no = ?');
      const hasQueue = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bridge_outbox'").get();
      const hasSprintHub = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sprinthub_deliveries'").get();
      for (const row of page.items) {
        const receipt = select.get(boxId, row.file, row.number);
        if (receipt) {
          receipt.delivery = hasQueue ? deliveryDetails(db, boxId, row.file, row.number) : null;
          receipt.sprintHub = hasSprintHub ? sprintHubDelivery(db, boxId, row.file, row.number) : null;
          receipts.set(row, receipt);
        }
      }
      status = 'AVAILABLE';
    } catch {
      status = 'UNAVAILABLE';
      receipts.clear();
    } finally {
      db?.close();
    }
  }
  return { ...page, items: page.items.map((row) => {
    const receipt = receipts.get(row);
    if (receipt && receipt.raw_line !== row.raw + '\r\n') {
      return { ...row, receivedAt: null, receiptStatus: 'CONFLICT' };
    }
    return { ...row, receivedAt: receipt?.received_at ?? null, delivery: receipt?.delivery ?? null,
      sprintHub: receipt?.sprintHub ?? null,
      receiptStatus: receipt ? 'RECEIVED' : status === 'AVAILABLE' ? 'PENDING' : status };
  }) };
}
