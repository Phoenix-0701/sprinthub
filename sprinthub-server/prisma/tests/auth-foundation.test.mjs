import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
const { PGlite } = await import(process.env.PGLITE_TEST_MODULE ?? '@electric-sql/pglite');
// In-memory PostgreSQL only: no .env loading and no external database connection.
const migrations = new URL('../migrations/', import.meta.url);
const names = (await readdir(migrations, { withFileTypes: true }))
  .filter(d => d.isDirectory()).map(d => d.name).sort();
const authMigration = '20261109000400_auth_foundation';
async function apply(db, list = names) {
  for (const name of list) await db.exec(await readFile(new URL(`${name}/migration.sql`, migrations), 'utf8'));
}
const hash = char => char.repeat(64);
const user = (id, email = `${id}@test.invalid`) =>
  `INSERT INTO users(id,email,full_name,updated_at) VALUES ('${id}','${email}','Test',now());`;
const refresh = (id = 'rt', char = 'a') =>
  `INSERT INTO refresh_tokens(id,session_id,token_hash,expires_at) VALUES ('${id}','session','${hash(char)}',now()+interval '7 days');`;
const token = (id = 'verify', char = 'b', purpose = 'VERIFY_EMAIL') =>
  `INSERT INTO auth_tokens(id,user_id,purpose,email,token_hash,expires_at) VALUES ('${id}','runner','${purpose}','runner@test.invalid','${hash(char)}',now()+interval '1 hour');`;
const invitation = (id = 'invite', char = 'c', race = 'race', role = 'TECHNICAL_SPECIALIST', duty = 'NULL') =>
  `INSERT INTO staff_invitations(id,race_id,email,role,duty_type,token_hash,invited_by_organizer_id,expires_at,updated_at) VALUES ('${id}','${race}','new-person@test.invalid','${role}',${duty},'${hash(char)}','org',now()+interval '7 days',now());`;

test('Authentication foundation database constraints', async t => {
  const db = new PGlite();
  try {
    await apply(db);
    await db.exec(user('org') + user('runner') + `
      INSERT INTO organizers(id) VALUES ('org');
      INSERT INTO races(id,name,organizer_id,updated_at) VALUES ('race','Race','org',now()),('race2','Other race','org',now());
      INSERT INTO race_distances(id,name,distance_km,entry_fee,race_id) VALUES ('d','10 km',10,0,'race');
      INSERT INTO checkpoints(id,sequence_order,cumulative_distance_km,checkpoint_type,distance_id) VALUES ('cp',1,0,'START','d');
      INSERT INTO auth_sessions(id,user_id,expires_at) VALUES ('session','runner',now()+interval '7 days');
    ` + refresh() + token() + invitation());
    async function check(name, sql, pattern = null, inspect = null) {
      await t.test(name, async () => {
        await db.exec('BEGIN');
        try {
          if (pattern) await assert.rejects(() => db.exec(sql), pattern);
          else {
            await db.exec(sql);
            if (inspect) await inspect(db);
          }
        } finally { await db.exec('ROLLBACK'); }
      });
    }
    await check('New users start pending verification', user('new'), null, async db => {
      const { rows } = await db.query("SELECT account_status,password_hash,email_verified_at FROM users WHERE id='new'");
      assert.deepEqual(rows[0], { account_status: 'PENDING_VERIFICATION', password_hash: null, email_verified_at: null });
    });
    await check('Case/space variants cannot create a second user identity', user('duplicate', ' RUNNER@Test.Invalid '), /users_email_normalized_key/);
    await check('Empty password hashes rejected', "UPDATE users SET password_hash=' ' WHERE id='runner'", /users_password_hash_nonempty/);
    await check('Session must reference an existing user', "UPDATE auth_sessions SET user_id='missing' WHERE id='session'", /foreign key/);
    await check('Session expiry must follow creation', "UPDATE auth_sessions SET expires_at=created_at WHERE id='session'", /auth_sessions_expiry_check/);
    await check('Refresh tokens store a digest, not raw tokens', "UPDATE refresh_tokens SET token_hash='plain-token' WHERE id='rt'", /refresh_tokens_hash_check/);
    await check('Only one unconsumed refresh token per session', refresh('rt2', 'd'), /refresh_tokens_one_live_per_session/);
    await check('Rotation keeps spent token history', "UPDATE refresh_tokens SET consumed_at=now() WHERE id='rt';" + refresh('rt2', 'd'), null, async db => {
      assert.equal((await db.query("SELECT count(*)::int AS n FROM refresh_tokens WHERE session_id='session'")).rows[0].n, 2);
      const result = await db.query("UPDATE refresh_tokens SET consumed_at=now() WHERE id='rt' AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>now() RETURNING id");
      assert.equal(result.rows.length, 0);
    });
    await check('Cannot consume a token after expiry', "UPDATE refresh_tokens SET consumed_at=expires_at WHERE id='rt'", /refresh_tokens_consumed_check/);
    await check('Refresh digest is globally unique', "UPDATE refresh_tokens SET consumed_at=now() WHERE id='rt';" + refresh('rt2', 'a'), /refresh_tokens_token_hash_key/);
    await check('One live verification token per user', token('verify2', 'd'), /auth_tokens_one_live_per_purpose/);
    await check('Reset and verification tokens can coexist', token('reset', 'd', 'RESET_PASSWORD'));
    await check('Resending requires revoking the earlier token', "UPDATE auth_tokens SET revoked_at=now() WHERE id='verify';" + token('verify2', 'd'));
    await check('Auth token email is canonical', "UPDATE auth_tokens SET email='RUNNER@test.invalid' WHERE id='verify'", /auth_tokens_email_check/);
    await check('Verification tokens require positive lifetime', "UPDATE auth_tokens SET expires_at=created_at WHERE id='verify'", /auth_tokens_expiry_check/);
    await check('Cannot mark a token both consumed and revoked', "UPDATE auth_tokens SET consumed_at=now(),revoked_at=now() WHERE id='verify'", /auth_tokens_terminal_check/);
    await check('Can invite an email with no user account', invitation('invite-other-race', 'd', 'race2'));
    await check('One pending invitation per email and race', invitation('duplicate', 'd'), /staff_invitations_one_pending_per_email/);
    await check('Invitation email must be canonical', "UPDATE staff_invitations SET email='New-Person@test.invalid' WHERE id='invite'", /staff_invitations_email_check/);
    await check('Revoking a pending invitation permits a replacement', "UPDATE staff_invitations SET status='REVOKED',revoked_at=now() WHERE id='invite';" + invitation('replacement', 'd'));
    await check('Accepted invitations require user and acceptance time', "UPDATE staff_invitations SET status='ACCEPTED' WHERE id='invite'", /staff_invitations_lifecycle_check/);
    await check('Acceptance cannot be timestamped after expiry', "UPDATE staff_invitations SET status='ACCEPTED',accepted_by_user_id='runner',accepted_at=expires_at WHERE id='invite'", /staff_invitations_lifecycle_check/);
    await check('Invitation issuer must be an organizer', "UPDATE staff_invitations SET invited_by_organizer_id='runner' WHERE id='invite'", /foreign key/);
    await check('Field staff must have a duty', invitation('staff', 'd', 'race2', 'FIELD_STAFF'), /staff_invitations_role_check/);
    await check('Field staff cannot receive specialist permissions', invitation('staff', 'd', 'race2', 'FIELD_STAFF', "'KIT_COUNTER'") + "UPDATE staff_invitations SET granted_rights=ARRAY['HANDLE_COMPLAINTS']::\"SpecialistPermissionCode\"[] WHERE id='staff'", /staff_invitations_role_check/);
    await check('Specialists cannot receive field-staff duties', "UPDATE staff_invitations SET duty_type='KIT_COUNTER' WHERE id='invite'", /staff_invitations_role_check/);
    await check('Checkpoint invitations retain actual checkpoint foreign keys', invitation('staff', 'd', 'race2', 'FIELD_STAFF', "'CHECKPOINT_STATION'") + "INSERT INTO staff_invitation_checkpoints VALUES ('staff','missing')", /foreign key/);
    await check('Checkpoint references cannot be duplicated', invitation('staff', 'd', 'race2', 'FIELD_STAFF', "'CHECKPOINT_STATION'") + "INSERT INTO staff_invitation_checkpoints VALUES ('staff','cp'),('staff','cp')", /staff_invitation_checkpoints_pkey/);
    await check('Deleting a session cascades its refresh history', "DELETE FROM auth_sessions WHERE id='session'", null, async db => {
      assert.equal((await db.query("SELECT count(*)::int AS n FROM refresh_tokens WHERE session_id='session'")).rows[0].n, 0);
    });
    await check('Revoking a session preserves rotation history for reuse detection', "UPDATE auth_sessions SET revoked_at=now(),revoke_reason='LOGOUT' WHERE id='session'", null, async db => {
      assert.equal((await db.query("SELECT count(*)::int AS n FROM refresh_tokens WHERE session_id='session'")).rows[0].n, 1);
    });
  } finally { await db.close(); }
});

test('Auth migration preserves legacy users without inventing passwords or verification', async () => {
  const db = new PGlite();
  try {
    await apply(db, names.filter(n => n < authMigration));
    await db.exec(user('legacy'));
    await apply(db, [authMigration]);
    const row = (await db.query("SELECT account_status,password_hash,email_verified_at FROM users WHERE id='legacy'")).rows[0];
    assert.deepEqual(row, { account_status: 'ACTIVE', password_hash: null, email_verified_at: null });
  } finally { await db.close(); }
});

test('Ambiguous legacy emails abort the migration atomically', async () => {
  const db = new PGlite();
  try {
    await apply(db, names.filter(n => n < authMigration));
    await db.exec(user('legacy1', 'User@test.invalid') + user('legacy2', 'user@test.invalid'));
    await assert.rejects(() => apply(db, [authMigration]), /Duplicate normalized user emails/);
    await db.exec('ROLLBACK');
    const row = (await db.query("SELECT to_regclass('public.auth_sessions') IS NULL AS rolled_back,(SELECT count(*)::int FROM users) AS users")).rows[0];
    assert.deepEqual(row, { rolled_back: true, users: 2 });
  } finally { await db.close(); }
});
