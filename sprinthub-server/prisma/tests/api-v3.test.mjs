import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
const { PGlite } = await import(
  process.env.PGLITE_TEST_MODULE ?? "@electric-sql/pglite"
);
// Always in-memory. Never loads .env or connects to DATABASE_URL.
const migrations = new URL("../migrations/", import.meta.url);
async function apply(db, names) {
  for (const name of names)
    await db.exec(
      await readFile(new URL(`${name}/migration.sql`, migrations), "utf8"),
    );
}
const names = (await readdir(migrations, { withFileTypes: true }))
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();
const base = `
INSERT INTO users(id,email,full_name,updated_at) VALUES ('org','org@test.invalid','Organizer',now()),('runner','runner@test.invalid','Runner',now()),('runner2','runner2@test.invalid','Runner 2',now());
INSERT INTO organizers VALUES ('org');
INSERT INTO runners(id) VALUES ('runner'),('runner2');
INSERT INTO races(id,name,organizer_id,updated_at,event_date) VALUES ('race','Race','org',now(),'2026-11-15'),('race2','Race 2','org',now(),'2026-11-15');
INSERT INTO race_distances(id,name,distance_km,entry_fee,race_id,capacity) VALUES ('d','21 km',21.0975,500000,'race',100),('d2','10 km',10,0,'race2',100);
INSERT INTO age_groups(id,label,min_age,max_age,gender_category,distance_id) VALUES ('ag','18-39',18,39,'MALE','d'),('ag2','18-39',18,39,'MALE','d2');
INSERT INTO start_waves(id,distance_id,gun_start_time,status) VALUES ('wave','d','2026-11-15 04:00:00','RUNNING');
`;
function order(
  id = "o",
  runner = "runner",
  distance = "d",
  group = "ag",
  amount = 500000,
) {
  const race = distance === "d" ? "race" : "race2";
  return `INSERT INTO registration_orders(id,race_id,amount_due,snapshot_captured_at,gender_category_snapshot,age_on_race_day_snapshot,age_group_id_snapshot,age_group_label_snapshot,age_group_min_snapshot,age_group_max_snapshot,payment_expires_at,updated_at)
    VALUES ('${id}','${race}',${amount},now(),'MALE',30,'${group}','18-39',18,39,now()+interval '30 minutes',now());
    INSERT INTO registration_entries(registration_id,runner_id,distance_id) VALUES ('${id}','${runner}','${distance}');`;
}
function payment(
  id = "p",
  registration = "o",
  amount = 500000,
  status = "SUCCESS",
) {
  return `INSERT INTO payment_transactions(id,registration_id,amount,status) VALUES ('${id}','${registration}',${amount},'${status}');
    INSERT INTO online_payments(transaction_id,gateway_name,provider_transaction_id) VALUES ('${id}','gateway','provider-${id}');`;
}
function result(
  id = "res",
  board = "v1",
  registration = "o",
  status = "FINISHED",
) {
  const ranks = status === "FINISHED" ? "1,1" : "NULL,NULL";
  return `INSERT INTO athlete_results(id,competition_status,gender_category_snapshot,age_on_race_day_snapshot,age_group_id_snapshot,age_group_label_snapshot,age_group_min_snapshot,age_group_max_snapshot,distance_km_snapshot,chip_time_ms,gun_time_ms,chip_time_seconds,gun_time_seconds,wave_id_snapshot,gun_start_time_snapshot,timing_evidence,gender_rank,age_group_rank,updated_at)
  VALUES ('${id}','${status}','MALE',30,'ag','18-39',18,39,21.0975,3600100,3610001,3601,3611,'wave','2026-11-15 04:00:00','{"start":"2026-11-15T04:00:09.901Z","finish":"2026-11-15T05:00:10.001Z"}',${ranks},now());
  INSERT INTO leaderboard_entries(athlete_result_id,leaderboard_version_id,registration_id) VALUES ('${id}','${board}','${registration}');`;
}
const seal = (id) =>
  `UPDATE leaderboard_versions SET status='VERIFIED' WHERE id='${id}'; UPDATE leaderboard_versions SET status='FINAL' WHERE id='${id}';`;
const publish = (id) =>
  `UPDATE leaderboard_versions SET status='PUBLISHED' WHERE id='${id}';`;
function correction(id = "v2", predecessor = "v1", number = 2) {
  return `INSERT INTO leaderboard_versions(id,distance_id,version_number,previous_version_id,correction_action,correction_reason,correction_payload,created_by_user_id,updated_at)
  VALUES ('${id}','d',${number},'${predecessor}','UPDATE_STATION_TIME','Verified finish evidence','{}','org',now());`;
}
const uuid = "6f4c1279-8d8e-4e10-95c6-e64c7e3789b3";
const hash = "a".repeat(64);
const idempotency = `INSERT INTO idempotency_records(id,user_id,method,path,key,request_hash,lease_token,lease_expires_at,expires_at,updated_at) VALUES ('idem','runner','POST','/api/v1/registrations','${uuid}','${hash}','${uuid}',now()+interval '2 minutes',now()+interval '24 hours',now());`;
const refund = (id, amount, status = "REQUESTED") =>
  `INSERT INTO payment_refunds(id,transaction_id,deduplication_key,amount,reason,status,updated_at) VALUES ('${id}','p','${id}',${amount},'OVERPAYMENT','${status}',now());`;
const webhook = (id = "ev", eventId = "event-1", transaction = "p") =>
  `INSERT INTO payment_webhook_events(id,provider,event_id,transaction_id,payload,payload_hash) VALUES ('${id}','gateway','${eventId}','${transaction}','{"status":"SUCCESS"}','${hash}');`;
const job = (id = "job", board = "v1", res = "res") =>
  `INSERT INTO outbox_jobs(id,type,deduplication_key,payload,leaderboard_version_id,athlete_result_id,updated_at) VALUES ('${id}','GENERATE_CERT_PDF','${id}','{}','${board}','${res}',now());`;

test("API v3 migrations and database invariants (isolated PostgreSQL/PGlite)", async (t) => {
  const db = new PGlite();
  try {
    await apply(db, names);
    await db.exec(
      "BEGIN;" +
        base +
        order() +
        order("o2", "runner2") +
        payment() +
        `UPDATE registration_orders SET settled_payment_transaction_id='p',payment_status='PAID',reservation_status='CONFIRMED' WHERE id='o';
      INSERT INTO leaderboard_versions(id,distance_id,version_number,updated_at) VALUES ('v1','d',1,now());` +
        result() +
        "COMMIT;",
    );
    async function check(name, sql, errorPattern = null, inspect = null) {
      await t.test(name, async () => {
        await db.exec("BEGIN");
        try {
          if (errorPattern) {
            await assert.rejects(async () => {
              await db.exec(sql);
              await db.exec("SET CONSTRAINTS ALL IMMEDIATE");
            }, errorPattern);
          } else {
            await db.exec(sql);
            await db.exec("SET CONSTRAINTS ALL IMMEDIATE");
            if (inspect) await inspect(db);
          }
        } finally {
          await db.exec("ROLLBACK");
        }
      });
    }
    await check(
      "Only one SprintHub account can be linked to each Google subject",
      "UPDATE users SET google_subject='test-sub' WHERE id IN ('runner','runner2')",
      /users_google_subject_key/,
    );
    await check(
      "An empty Google subject is not a valid account link",
      "UPDATE users SET google_subject='  ' WHERE id='runner'",
      /users_google_subject_nonempty/,
    );
    for (const assignment of [
      "payment_bank_name='Test'",
      "payment_account_number='00012'",
      "payment_bank_name=' ',payment_account_number='00012'",
      "payment_bank_name='Test',payment_account_number='0012x'",
    ]) {
      await check(
        `Incomplete or invalid payment account rejected (${assignment})`,
        `UPDATE races SET ${assignment} WHERE id='race'`,
        /races_payment_account_pair/,
      );
    }
    await check(
      "Bank account number keeps leading zeroes and does not require a QR",
      "UPDATE races SET payment_bank_name='Test',payment_account_number='00012' WHERE id='race'",
      null,
      async (db) => {
        const { rows } = await db.query(
          "SELECT payment_account_number, payment_qr_image FROM races WHERE id='race'",
        );
        assert.deepEqual(rows, [
          { payment_account_number: "00012", payment_qr_image: null },
        ]);
      },
    );
    for (const zone of ["UTC", "Asia/Ho_Chi_Minh"]) {
      const local = `SET LOCAL TIME ZONE '${zone}';`;
      await check(
        `UTC settlement, BIB and publication instants in ${zone}`,
        local +
          payment("pt", "o2", 500000, "PAYMENT_PENDING") +
          `INSERT INTO bib_change_histories(id,registration_id,new_bib_number,reason,changed_by_user_id)
           VALUES ('b1','o2','12','assign','org');` +
          seal("v1") +
          publish("v1"),
        null,
        async (db) => {
          const [row] = (
            await db.query(`SELECT current_setting('TimeZone') AS zone,
            transaction_time = (now() AT TIME ZONE 'UTC')::timestamp(3) AS payment,
            changed_at = (now() AT TIME ZONE 'UTC')::timestamp(3) AS bib,
            finalized_at = (now() AT TIME ZONE 'UTC')::timestamp(3) AS sealed,
            published_at = finalized_at AND d.first_published_at = published_at AS published
            FROM payment_transactions p, bib_change_histories b, leaderboard_versions v,
              race_distances d WHERE p.id='pt' AND b.id='b1' AND v.id='v1' AND d.id='d'`)
          ).rows;
          assert.deepEqual(row, {
            zone,
            payment: true,
            bib: true,
            sealed: true,
            published: true,
          });
        },
      );
      await check(
        `Idempotency key with one UTC hour left remains protected in ${zone}`,
        local +
          idempotency
            .replaceAll("now()", "(now() AT TIME ZONE 'UTC')")
            .replace("24 hours", "1 hour") +
          "DELETE FROM idempotency_records WHERE id='idem';",
        /unexpired idempotency/,
      );
    }
    await check(
      "A complete order and ternary entry commit without invalid NEW/OLD access",
      order("new", "runner", "d2", "ag2", 0),
    );
    await check(
      "Orphan order rejected at deferred constraint",
      `DELETE FROM registration_entries WHERE registration_id='o2';`,
      /required child/,
    );
    await check(
      "Moving entry cannot orphan old order",
      order("new").split("INSERT INTO registration_entries")[0] +
        `UPDATE registration_entries SET registration_id='new' WHERE registration_id='o2';`,
      /required child/,
    );
    await check(
      "New orders cannot use legacy escape hatch",
      `INSERT INTO registration_orders(id,race_id,snapshot_state,updated_at) VALUES ('x','race','LEGACY_UNVERIFIED',now());`,
      /require captured/,
    );
    await check(
      "New orders require a complete price and classification snapshot",
      `INSERT INTO registration_orders(id,race_id,updated_at) VALUES ('x','race',now());`,
      /v3_order_snapshot|v3_hold_expiry/,
    );
    await check(
      "P0-01 captured order cannot claim a different upper bound",
      order("new", "runner", "d2", "ag2", 0).replace("18,39,now()", "18,40,now()"),
      /Classification bounds/,
    );
    await check(
      "P0-01 referenced age bounds are frozen",
      "UPDATE age_groups SET max_age=40 WHERE id='ag'",
      /Cannot redefine an age group/,
    );
    await check(
      "P0-01 referenced labels can be renamed without changing snapshots",
      "UPDATE age_groups SET label='New title' WHERE id='ag'",
    );
    await check(
      "Changing the distance price does not change existing order snapshot",
      `UPDATE race_distances SET entry_fee=600000 WHERE id='d';`,
      null,
      async (db) =>
        assert.equal(
          (
            await db.query(
              "SELECT amount_due::text AS amount FROM registration_orders WHERE id='o'",
            )
          ).rows[0].amount,
          "500000.00",
        ),
    );
    await check(
      "Order price cannot be overwritten",
      `UPDATE registration_orders SET amount_due=600000 WHERE id='o';`,
      /snapshots are immutable/,
    );
    await check(
      "Registration classification remains a registration-time snapshot",
      `UPDATE registration_orders SET age_on_race_day_snapshot=31 WHERE id='o';`,
      /snapshots are immutable/,
    );
    await check(
      "Cross-distance age group is rejected",
      order("new", "runner", "d2", "ag", 0),
      /group does not match/,
    );
    await check(
      "Expired lease does not permit a negative hold interval",
      `UPDATE registration_orders SET payment_expires_at=created_at-interval '1 second' WHERE id='o2';`,
      /v3_hold_expiry/,
    );
    await check(
      "Attempt uses price snapshot even if live entry fee changes",
      `UPDATE race_distances SET entry_fee=600000 WHERE id='d';` +
        payment("p2", "o2"),
      null,
    );
    await check(
      "Attempt using current fee instead of snapshot is rejected",
      payment("p2", "o2", 600000),
      /price snapshot/,
    );
    await check(
      "Multiple successful attempts are preserved as evidence",
      payment("p2", "o", 500000, "OVERPAID_REFUND_REQUIRED"),
    );
    await check(
      "Manual receipt cannot downgrade a paid order",
      `UPDATE registration_orders SET payment_status='PAYMENT_PENDING' WHERE id='o';`,
      /Cannot downgrade/,
    );
    await check(
      "Failed callback cannot overwrite captured payment",
      `UPDATE payment_transactions SET status='FAILED' WHERE id='p';`,
      /Cannot discard/,
    );
    await check(
      "Paid order cannot settle another registration payment",
      `UPDATE registration_orders SET settled_payment_transaction_id='p',payment_status='PAID' WHERE id='o2';`,
      /matching payment/,
    );
    await check(
      "Paid fee requires successful attempt",
      `UPDATE registration_orders SET payment_status='PAID' WHERE id='o2';`,
      /require the settled/,
    );
    await check(
      "Free registration can be PAID without synthetic payment attempt",
      order("free", "runner", "d2", "ag2", 0) +
        `UPDATE registration_orders SET payment_status='PAID',reservation_status='CONFIRMED' WHERE id='free';`,
    );
    await check(
      "Payment subtype cannot be removed",
      `DELETE FROM online_payments WHERE transaction_id='p';`,
      /required child/,
    );
    await check(
      "Webhook provider event IDs deduplicate",
      webhook() + webhook("ev2"),
      /unique constraint/,
    );
    await check(
      "Distinct callbacks for same attempt are retained",
      webhook() + webhook("ev2", "event-2"),
    );
    await check(
      "Webhook cannot target a gateway other than its attempt gateway",
      webhook().replace("'gateway'", "'other'"),
      /foreign key/,
    );
    await check(
      "Unsigned webhook cannot be marked processed",
      webhook() +
        `UPDATE payment_webhook_events SET status='PROCESSED',processed_at=now() WHERE id='ev';`,
      /v3_webhook_domain/,
    );
    await check(
      "Webhook payload cannot be replaced on replay",
      webhook() +
        `UPDATE payment_webhook_events SET payload='{}' WHERE id='ev';`,
      /payload are immutable/,
    );
    await check(
      "Partial refunds reserve at most original paid amount",
      refund("r1", 300000) + refund("r2", 200000),
    );
    await check(
      "Refund exceeding paid amount rejected",
      refund("r1", 300000) + refund("r2", 200001),
      /exceeds captured/,
    );
    await check(
      "Canceled refund releases refundable balance",
      refund("r1", 300000) +
        `UPDATE payment_refunds SET status='CANCELED' WHERE id='r1';` +
        refund("r2", 500000),
    );
    await check(
      "Successful refund requires accounting evidence",
      refund("r1", 500000) +
        `UPDATE payment_refunds SET status='SUCCEEDED' WHERE id='r1';`,
      /v3_refund_domain/,
    );
    await check(
      "Successful refund with actor/reference is retained",
      refund("r1", 500000) +
        `UPDATE payment_refunds SET status='SUCCEEDED',processed_by_user_id='org',external_reference='bank-001',completed_at=now() WHERE id='r1';`,
    );
    await check(
      "Refund history cannot be erased",
      refund("r1", 500000) + `DELETE FROM payment_refunds WHERE id='r1';`,
      /cannot be deleted/,
    );
    await check(
      "Repeated refund request does not reserve money twice",
      refund("r1", 1) + refund("r1", 1),
      /unique constraint/,
    );
    await check(
      "Negative original milliseconds rejected",
      `UPDATE athlete_results SET chip_time_ms=-1 WHERE id='res';`,
      /v3_result_times/,
    );
    await check(
      "Rounding uses ceiling not floor",
      `UPDATE athlete_results SET chip_time_seconds=3600 WHERE id='res';`,
      /v3_result_times/,
    );
    await check(
      "Non-finishers cannot keep ranks",
      `UPDATE athlete_results SET competition_status='DSQ' WHERE id='res';`,
      /v3_result_times/,
    );
    await check(
      "Missing timing is acceptable for a non-finisher",
      `UPDATE athlete_results SET competition_status='DNS',gender_rank=NULL,age_group_rank=NULL,chip_time_ms=NULL,gun_time_ms=NULL,chip_time_seconds=NULL,gun_time_seconds=NULL WHERE id='res';`,
    );
    await check(
      "Editing verified result makes board provisional",
      `UPDATE leaderboard_versions SET status='VERIFIED' WHERE id='v1'; UPDATE athlete_results SET status_reason='reviewed' WHERE id='res';`,
      null,
      async (db) =>
        assert.equal(
          (
            await db.query(
              "SELECT status FROM leaderboard_versions WHERE id='v1'",
            )
          ).rows[0].status,
          "PROVISIONAL",
        ),
    );
    await check(
      "Cannot finalize unresolved result",
      `UPDATE athlete_results SET competition_status='NEEDS_VERIFICATION',gender_rank=NULL,age_group_rank=NULL WHERE id='res';` +
        seal("v1"),
      /unresolved/,
    );
    await check(
      "Cannot edit a finalized result",
      seal("v1") +
        `UPDATE athlete_results SET status_reason='overwrite' WHERE id='res';`,
      /Sealed result is immutable/,
    );
    await check(
      "Cannot delete historical result link",
      seal("v1") +
        `DELETE FROM leaderboard_entries WHERE athlete_result_id='res';`,
      /sealed result board/,
    );
    await check(
      "Cannot append result to sealed version",
      seal("v1") + result("res2", "v1", "o2"),
      /sealed result board/,
    );
    await check(
      "Cannot delete version history",
      `DELETE FROM leaderboard_versions WHERE id='v1';`,
      /history cannot be deleted/,
    );
    await check(
      "Cannot reopen published version",
      seal("v1") +
        publish("v1") +
        `UPDATE leaderboard_versions SET status='PROVISIONAL' WHERE id='v1';`,
      /Published version is immutable/,
    );
    await check(
      "Correction must extend latest sealed version",
      correction(),
      /latest sealed/,
    );
    await check(
      "Correction cannot commit as an unfinished draft",
      seal("v1") + correction() + result("res2", "v2"),
      /Correction must commit sealed/,
    );
    await check(
      "Correction must retain all predecessor registrations",
      seal("v1") + correction() + seal("v2"),
      /retain every registration/,
    );
    await check(
      "Correction creates new immutable rows and preserves first publication",
      seal("v1") +
        publish("v1") +
        correction() +
        result("res2", "v2") +
        seal("v2") +
        publish("v2"),
      null,
      async (db) => {
        const row = (
          await db.query(
            "SELECT d.first_published_at=v.published_at AS preserved,d.current_leaderboard_version_id FROM race_distances d JOIN leaderboard_versions v ON v.id='v1' WHERE d.id='d'",
          )
        ).rows[0];
        assert.equal(row.preserved, true);
        assert.equal(row.current_leaderboard_version_id, "v2");
      },
    );
    await check(
      "Cannot restart complaint deadline",
      seal("v1") +
        publish("v1") +
        `UPDATE race_distances SET first_published_at=now()+interval '1 day' WHERE id='d';`,
      /publication time is immutable/,
    );
    await check(
      "Cannot start complaint window before publication",
      `UPDATE race_distances SET first_published_at=now() WHERE id='d';`,
      /must come from a published/,
    );
    await check(
      "Cannot assign current version of another distance",
      `UPDATE race_distances SET current_leaderboard_version_id='v1' WHERE id='d2';`,
      /another distance/,
    );
    await check("Outbox enqueue rolled back with business transaction", job());
    await check(
      "Outbox deduplication key blocks duplicate enqueue",
      job() + job(),
      /unique constraint/,
    );
    await check(
      "Outbox payload must pin matching result/version",
      seal("v1") + correction() + job("job", "v2", "res"),
      /pinned version/,
    );
    await check(
      "Outbox claim requires a lease",
      job() + `UPDATE outbox_jobs SET status='PROCESSING' WHERE id='job';`,
      /v3_outbox_domain/,
    );
    await check(
      "Outbox can be claimed and completed",
      job() +
        `UPDATE outbox_jobs SET status='PROCESSING',locked_by='worker',lease_token='${uuid}',lease_expires_at=now()+interval '1 minute',attempts=1 WHERE id='job'; UPDATE outbox_jobs SET status='COMPLETED',locked_by=NULL,lease_token=NULL,lease_expires_at=NULL,completed_at=now() WHERE id='job';`,
    );
    await check(
      "Idempotency retries use same user/method/path/key scope",
      idempotency + idempotency.replace("'idem'", "'idem2'"),
      /unique constraint/,
    );
    await check(
      "Same idempotency key can be used on different resource",
      idempotency +
        idempotency
          .replace("'idem'", "'idem2'")
          .replace("/api/v1/registrations", "/api/v1/waves/w1/gun-start"),
    );
    await check(
      "Request hash cannot be changed under same key",
      idempotency +
        `UPDATE idempotency_records SET request_hash='${"b".repeat(64)}' WHERE id='idem';`,
      /request hash are immutable/,
    );
    await check(
      "Cannot delete request key before retention expiry",
      idempotency + `DELETE FROM idempotency_records WHERE id='idem';`,
      /unexpired idempotency/,
    );
    await check(
      "Completed idempotency response cannot be changed",
      idempotency +
        `UPDATE idempotency_records SET status='COMPLETED',response_status=201,response_body='{"id":"o"}' WHERE id='idem'; UPDATE idempotency_records SET response_body='{}' WHERE id='idem';`,
      /response is immutable/,
    );
    await check(
      "Certificate requires sealed result",
      `INSERT INTO e_certificates(id,athlete_result_id,pdf_file_url) VALUES ('cert','res','private/cert.pdf');`,
      /current sealed FINISHED/,
    );
    await check(
      "Stale certificate worker cannot reactivate prior version",
      seal("v1") +
        publish("v1") +
        correction() +
        result("res2", "v2", "o", "DSQ") +
        seal("v2") +
        publish("v2") +
        `INSERT INTO e_certificates(id,athlete_result_id,pdf_file_url) VALUES ('cert','res','private/cert.pdf');`,
      /stale worker/,
    );
    await check(
      "DSQ result cannot receive a certificate",
      seal("v1") +
        publish("v1") +
        correction() +
        result("res2", "v2", "o", "DSQ") +
        seal("v2") +
        publish("v2") +
        `INSERT INTO e_certificates(id,athlete_result_id,pdf_file_url) VALUES ('cert','res2','private/cert.pdf');`,
      /FINISHED/,
    );
    await check(
      "One open complaint includes pending corrections",
      `INSERT INTO complaint_orders(id,complaint_type,resolution_status,updated_at) VALUES ('c1','TIME','PENDING_CORRECTION',now()),('c2','TIME','OPEN',now()); INSERT INTO complaint_resolutions(complaint_id,athlete_result_id) VALUES ('c1','res'),('c2','res');`,
      /Only one open complaint/,
    );
    await check(
      "Closed complaint can coexist with open complaint",
      `INSERT INTO complaint_orders(id,complaint_type,resolution_status,updated_at) VALUES ('c1','TIME','REJECTED',now()),('c2','TIME','OPEN',now()); INSERT INTO complaint_resolutions(complaint_id,athlete_result_id) VALUES ('c1','res'),('c2','res');`,
    );
    await check(
      "Reopening another complaint is checked on parent status update",
      `INSERT INTO complaint_orders(id,complaint_type,resolution_status,updated_at) VALUES ('c1','TIME','REJECTED',now()),('c2','TIME','OPEN',now()); INSERT INTO complaint_resolutions(complaint_id,athlete_result_id) VALUES ('c1','res'),('c2','res'); UPDATE complaint_orders SET resolution_status='PENDING_CORRECTION' WHERE id='c1';`,
      /Only one open complaint/,
    );
    assert.equal(
      (await db.query("SELECT count(*)::int AS n FROM outbox_jobs")).rows[0].n,
      0,
      "rolled-back jobs must not survive",
    );
  } finally {
    await db.close();
  }
});

test("Existing data survives additive migrations without invented snapshots", async () => {
  const db = new PGlite();
  try {
    await apply(db, names.slice(0, 2));
    await db.exec(
      "BEGIN;" +
        base +
        `
      INSERT INTO registration_orders(id,race_id,updated_at) VALUES ('old-order','race',now());
      INSERT INTO registration_entries(registration_id,runner_id,distance_id) VALUES ('old-order','runner','d');
      INSERT INTO leaderboard_versions(id,distance_id,version_number,status,published_at) VALUES ('old-v','d',1,'PUBLISHED','2026-11-01');
      INSERT INTO athlete_results(id,chip_time_seconds,gun_time_seconds,competition_status,updated_at) VALUES ('old-res',3601,3611,'FINISHED',now());
      INSERT INTO leaderboard_entries(athlete_result_id,leaderboard_version_id,registration_id) VALUES ('old-res','old-v','old-order');
      COMMIT;`,
    );
    await apply(db, names.slice(2));
    assert.deepEqual((await db.query('SELECT live_tracking_enabled FROM races ORDER BY id')).rows,
      [{live_tracking_enabled:false},{live_tracking_enabled:false}]);
    const orderRow = (
      await db.query(
        "SELECT amount_due,snapshot_state,reservation_status FROM registration_orders WHERE id='old-order'",
      )
    ).rows[0];
    assert.deepEqual(orderRow, {
      amount_due: null,
      snapshot_state: "LEGACY_UNVERIFIED",
      reservation_status: "LEGACY_UNVERIFIED",
    });
    const resultRow = (
      await db.query(
        "SELECT chip_time_seconds,chip_time_ms,timing_precision,snapshot_state FROM athlete_results WHERE id='old-res'",
      )
    ).rows[0];
    assert.deepEqual(resultRow, {
      chip_time_seconds: 3601,
      chip_time_ms: null,
      timing_precision: "LEGACY_SECONDS",
      snapshot_state: "LEGACY_UNVERIFIED",
    });
    assert.equal(
      (
        await db.query(
          "SELECT first_published_at='2026-11-01'::timestamp AS preserved,current_leaderboard_version_id FROM race_distances WHERE id='d'",
        )
      ).rows[0].preserved,
      true,
    );
    await assert.rejects(
      () =>
        db.exec(
          "UPDATE athlete_results SET chip_time_seconds=1 WHERE id='old-res'",
        ),
      /Sealed result/,
    );
  } finally {
    await db.close();
  }
});

test("Race operations migration repairs a completed race and its editable DNS queue only", async () => {
  const db = new PGlite();
  const migration = '20261203000100_race_operations_review';
  try {
    await apply(db, names.filter(name => name < migration));
    await db.exec('BEGIN;' + base + order() +
      `UPDATE races SET status='IN_PROGRESS';
       UPDATE registration_orders SET wave_id='wave' WHERE id='o';
       INSERT INTO leaderboard_versions(id,distance_id,version_number,updated_at) VALUES ('v1','d',1,now());` +
      result('res','v1','o','DNS_PROPOSED') +
      `UPDATE race_distances SET timing_closed_at=now(),current_leaderboard_version_id='v1' WHERE id='d'; COMMIT;`);
    await apply(db,[migration]);
    assert.deepEqual((await db.query('SELECT status FROM races ORDER BY id')).rows.map(r=>r.status),['COMPLETED','IN_PROGRESS']);
    assert.deepEqual((await db.query("SELECT timing_evidence->'flags' AS flags FROM athlete_results WHERE id='res'")).rows[0].flags,['NO_READS_ON_COURSE']);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_logs WHERE action='COMPLETE_RACE'")).rows[0].n,1);
    await assert.rejects(db.exec("UPDATE race_distances SET timing_canceled_at=now() WHERE id='d'"),/race_distance_closed_or_canceled/);
  } finally { await db.close(); }
});

test("09–11 upgrade repairs editable results and preserves unknown historical lock times", async () => {
  const db = new PGlite();
  const first = '20261204000100_race_review_enums';
  try {
    await apply(db,names.filter(n=>n<first));
    await db.exec('BEGIN;'+base+order()+order('o2','runner2')+payment()+
      `UPDATE races SET status='CLOSED_REGISTRATION' WHERE id='race';
       INSERT INTO start_waves(id,distance_id,status) VALUES ('waveB','d','CANCELED');
       UPDATE registration_orders SET wave_id=CASE WHEN id='o' THEN 'waveB' ELSE 'wave' END;
       INSERT INTO checkpoints(id,distance_id,checkpoint_type,sequence_order,cumulative_distance_km) VALUES ('st','d','START',0,0);
       INSERT INTO leaderboard_versions(id,distance_id,version_number,updated_at) VALUES ('v1','d',1,now());`+
      result('lost','v1','o','DNS_PROPOSED')+result('onCourse','v1','o2','DNF_PROPOSED')+
      `UPDATE athlete_results SET timing_evidence='{"flags":["COT_EXCEEDED"],"passages":[{"checkpointId":"st"}]}' WHERE id='onCourse';
       UPDATE race_distances SET current_leaderboard_version_id='v1' WHERE id='d';
       UPDATE leaderboard_versions SET status='VERIFIED' WHERE id='v1';COMMIT;`);
    await apply(db,names.filter(n=>n>=first));
    assert.deepEqual((await db.query('SELECT id,competition_status FROM athlete_results ORDER BY id')).rows,[
      {id:'lost',competition_status:'WAVE_CANCELED'},{id:'onCourse',competition_status:'STARTED'}]);
    assert.equal((await db.query("SELECT gun_start_time_snapshot FROM athlete_results WHERE id='lost'")).rows[0].gun_start_time_snapshot,null);
    assert.equal((await db.query("SELECT status FROM leaderboard_versions WHERE id='v1'")).rows[0].status,'PROVISIONAL');
    assert.equal((await db.query("SELECT seat_allocation_locked_at AS stamp FROM races WHERE id='race'")).rows[0].stamp,null);
    assert.equal((await db.query("SELECT hold_expires_at_snapshot FROM payment_transactions WHERE id='p'")).rows[0].hold_expires_at_snapshot,null);
    await assert.rejects(db.exec("UPDATE payment_transactions SET transaction_time=transaction_time+interval '10 seconds' WHERE id='p'"),/immutable/);
    await assert.rejects(db.exec("UPDATE payment_transactions SET hold_expires_at_snapshot=now() WHERE id='p'"),/immutable/);
    await db.exec("UPDATE races SET status='APPROVED' WHERE id='race';UPDATE races SET status='CLOSED_REGISTRATION' WHERE id='race'");
    const lockTime=async()=>(await db.query("SELECT seat_allocation_locked_at::text AS stamp FROM races WHERE id='race'")).rows[0].stamp;
    const stamp=await lockTime(); assert.ok(stamp);
    await db.exec("UPDATE races SET status='IN_PROGRESS' WHERE id='race'");
    assert.equal(await lockTime(),stamp);
  } finally { await db.close(); }
});

test("Applied migrations match Prisma columns, indexes and foreign keys", async () => {
  const actual = new PGlite();
  const expected = new PGlite();
  try {
    const cli =
      process.env.PRISMA_TEST_CLI ??
      fileURLToPath(
        new URL("../../node_modules/prisma/build/index.js", import.meta.url),
      );
    const sql = execFileSync(
      process.execPath,
      [
        cli,
        "migrate",
        "diff",
        "--from-empty",
        "--to-schema-datamodel",
        fileURLToPath(new URL("../schema.prisma", import.meta.url)),
        "--script",
      ],
      {
        cwd: tmpdir(),
        encoding: "utf8",
        env: {
          ...process.env,
          DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused",
          DIRECT_URL: "postgresql://unused:unused@127.0.0.1:1/unused",
        },
        maxBuffer: 4 * 1024 * 1024,
      },
    );
    await apply(actual, names);
    await expected.exec(sql);
    for (const query of [
      `SELECT table_name,column_name,udt_name,is_nullable,column_default,numeric_precision,numeric_scale,character_maximum_length FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,column_name`,
      `SELECT c.relname AS table_name,k.conname,pg_get_constraintdef(k.oid) AS definition FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND k.contype IN ('p','u','f') ORDER BY c.relname,k.conname`,
      `SELECT tablename,indexname,indexdef FROM pg_indexes WHERE schemaname='public'
       -- Prisma 6 cannot express these indexes; auth-foundation.test.mjs tests their behavior.
       AND indexname NOT IN ('users_email_normalized_key', 'refresh_tokens_one_live_per_session',
         'auth_tokens_one_live_per_purpose', 'staff_invitations_one_pending_per_email')
       ORDER BY tablename,indexname`,
    ])
      assert.deepEqual(
        (await actual.query(query)).rows,
        (await expected.query(query)).rows,
      );
  } finally {
    await actual.close();
    await expected.close();
  }
});

test("Correction before first publication can be published in a later transaction", async () => {
  const db = new PGlite();
  try {
    await apply(db, names);
    await db.exec(
      "BEGIN;" +
        base +
        order() +
        `INSERT INTO leaderboard_versions(id,distance_id,version_number,updated_at) VALUES ('v1','d',1,now());` +
        result() +
        seal("v1") +
        "COMMIT;",
    );
    await db.exec(
      "BEGIN;" + correction() + result("res2", "v2") + seal("v2") + "COMMIT;",
    );
    await assert.rejects(
      () => db.exec(publish("v1")),
      /Only the current version/,
    );
    await db.exec("BEGIN;" + publish("v2") + "COMMIT;");
    assert.equal(
      (
        await db.query(
          "SELECT d.first_published_at=v.published_at AS correct FROM race_distances d JOIN leaderboard_versions v ON v.id='v2' WHERE d.id='d'",
        )
      ).rows[0].correct,
      true,
    );
  } finally {
    await db.close();
  }
});

test("P0-02 migration links only the single pending receipt on the same order", async () => {
  const db = new PGlite();
  try {
    const index = names.indexOf("20261216000100_registration_result_integrity");
    assert.ok(index > 0);
    await apply(db, names.slice(0, index));
    await db.exec(
      "BEGIN;" + base + order() + order("o2", "runner2") +
      `INSERT INTO payment_transactions(id,registration_id,amount,status) VALUES
        ('one','o',500000,'PAYMENT_PENDING'),('two','o2',500000,'PAYMENT_PENDING'),
        ('three','o2',500000,'PAYMENT_PENDING'),('rejected','o',500000,'REJECTED');
       INSERT INTO manual_bank_transfers(transaction_id,receipt_image_url)
         SELECT id,'test/'||id FROM payment_transactions;
       UPDATE registration_orders SET payment_status='PAYMENT_PENDING',
         reservation_status='CONFIRMED',payment_expires_at=NULL;
       COMMIT;`,
    );
    const check = await readFile(new URL("../checks/p0-integrity.sql", import.meta.url), "utf8");
    // Reproduce a group redefined before bounds became immutable.
    await db.exec("UPDATE age_groups SET max_age=45 WHERE id='ag'");
    const review = async () => (await db.query(check)).rows.map((r) => [
      r.issue, r.reference_id, Number(r.observed_count),
    ]);
    const issues = [
      ["CLASSIFICATION_SNAPSHOT_CONFLICT", "ag", 1],
      ["MANUAL_HOLD_REVIEW_REQUIRED", "o2", 2],
    ];
    assert.deepEqual(await review(), issues);
    await apply(db, [names[index]]);
    assert.deepEqual(await review(), issues);
    const read = async () =>
      (await db.query("SELECT manual_hold_transaction_id AS receipt FROM registration_orders ORDER BY id")).rows;
    assert.deepEqual(await read(), [{ receipt: "one" }, { receipt: null }]);
    await assert.rejects(
      () => db.exec("UPDATE registration_orders SET manual_hold_transaction_id='two' WHERE id='o'"),
      /Receipt must be pending on this registration/,
    );
    await db.exec("UPDATE registration_orders SET reservation_status='RELEASED' WHERE id='o'");
    assert.deepEqual(await read(), [{ receipt: null }, { receipt: null }]);
  } finally {
    await db.close();
  }
});
