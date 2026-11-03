// Key rotation, step 2: after adding a new FIELD_ENCRYPTION_KEY_V<n> alongside the
// old key(s), new writes already use it (crypto.js always picks the highest version).
// This migrates EXISTING rows so old ciphertext isn't left depending on a key you may
// eventually want to retire. Safe to run repeatedly - values already on the latest
// version are skipped. Not part of the running app - run manually:
//
//   node scripts/reencrypt-to-latest.js           (dry run, writes nothing)
//   node scripts/reencrypt-to-latest.js --apply    (writes the re-encrypted fields)
//
// Only remove an old key after a run that ends with "Safe to remove older keys: yes".
//
// Safety rules, each one learned or checked the hard way:
// - Every encrypted column in the schema is listed below, appointments included. The
//   first version only knew the three patient columns, so a rotation re-encrypted every
//   patient but left appointment reasons on the old key; retiring that key then made
//   every scheduling panel with an older appointment fail. A test now fails if a new
//   *Enc column appears in schema.prisma without being added here.
// - A new ciphertext is decrypted again and compared before it is written.
// - The write only lands if the stored value is still the one that was read, so an
//   edit made through the app while this runs is never overwritten with older text.
// - Rows are read in batches, never all at once.
require('dotenv').config();
const { encryptField, decryptField, storedVersion, currentActiveVersion } = require('../src/lib/crypto');

const ENCRYPTED_COLUMNS = {
  patient: ['ssnEnc', 'diagnosisEnc', 'medicationHistoryEnc'],
  appointment: ['reasonEnc'],
};

const BATCH = 200;

async function reencrypt(prisma, { apply = false, log = console.log } = {}) {
  const target = currentActiveVersion();
  log(`Active key version: v${target}`);
  const totals = { rewritten: 0, rows: 0, changedUnderUs: 0, remaining: 0 };

  for (const [model, columns] of Object.entries(ENCRYPTED_COLUMNS)) {
    const select = Object.fromEntries([['id', true], ...columns.map((c) => [c, true])]);
    let cursor = null;
    for (;;) {
      const rows = await prisma[model].findMany({
        select,
        orderBy: { id: 'asc' },
        take: BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (const row of rows) {
        const data = {};
        const where = { id: row.id };
        for (const column of columns) {
          const stored = row[column];
          if (!stored || storedVersion(stored) === target) continue;
          const plaintext = decryptField(stored);
          const fresh = encryptField(plaintext);
          if (storedVersion(fresh) !== target || decryptField(fresh) !== plaintext) {
            throw new Error(`Round-trip check failed for ${model} ${row.id} ${column}; nothing written for it`);
          }
          data[column] = fresh;
          where[column] = stored;
        }
        const fields = Object.keys(data);
        if (fields.length === 0) continue;
        totals.rows++;
        log(`${apply ? 'writing' : '[dry run]'} ${model} ${row.id}: ${fields.join(', ')}`);
        if (!apply) {
          totals.rewritten += fields.length;
          totals.remaining += fields.length;
          continue;
        }
        const { count } = await prisma[model].updateMany({ where, data });
        if (count === 1) {
          totals.rewritten += fields.length;
        } else {
          totals.changedUnderUs++;
          totals.remaining += fields.length;
          log(`  skipped ${model} ${row.id}: it changed while this ran; run again to pick it up`);
        }
      }
      if (rows.length < BATCH) break;
      cursor = rows[rows.length - 1].id;
    }
  }

  if (totals.rows === 0) {
    log(`Nothing to do - every encrypted field is already on v${target}.`);
  } else {
    log(`${apply ? 'Re-encrypted' : 'Would re-encrypt'} ${totals.rewritten} field(s) across ${totals.rows} row(s) to v${target}.`);
    if (!apply) log('Re-run with --apply to write these.');
  }
  log(`Safe to remove older keys: ${totals.remaining === 0 ? 'yes' : 'no'}`);
  return totals;
}

if (require.main === module) {
  const prisma = require('../src/lib/prisma');
  reencrypt(prisma, { apply: process.argv.includes('--apply') })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}

module.exports = { reencrypt, ENCRYPTED_COLUMNS };
