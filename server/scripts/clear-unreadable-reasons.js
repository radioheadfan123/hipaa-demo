// Cleanup after a key was retired too early: finds encrypted values that no key on this
// server can decrypt any more, clears unreadable APPOINTMENT REASONS, and only reports
// anything else. Written for 2026-10-22, when V2 was removed before appointment reasons
// had been moved to V3 (the old re-encrypt script didn't know that column existed).
//
// A scheduling note is safe to drop: the visit, its type, time and status all stay, and
// the front desk can type a new reason. Patient SSN, diagnosis and medication history are
// never cleared here; losing clinical data is a human decision, so they are only listed.
//
// Every cleared reason gets an UPDATE audit row under the admin named with --as, in the
// same transaction as the change, so the cleanup itself is on the record.
//
//   node scripts/clear-unreadable-reasons.js --as admin@demo.clinic           (dry run)
//   node scripts/clear-unreadable-reasons.js --as admin@demo.clinic --apply   (writes)
require('dotenv').config();
const { decryptField } = require('../src/lib/crypto');
const { auditedTransaction } = require('../src/lib/audit');
const { ENCRYPTED_COLUMNS } = require('./reencrypt-to-latest');

const BATCH = 200;

function unreadable(stored) {
  if (!stored) return null;
  try {
    decryptField(stored);
    return null;
  } catch (err) {
    return err.message;
  }
}

async function* rows(prisma, model, columns) {
  const select = Object.fromEntries([['id', true], ...columns.map((c) => [c, true])]);
  if (model === 'appointment') select.patientId = true;
  let cursor = null;
  for (;;) {
    const batch = await prisma[model].findMany({
      select, orderBy: { id: 'asc' }, take: BATCH, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    yield* batch;
    if (batch.length < BATCH) return;
    cursor = batch[batch.length - 1].id;
  }
}

async function clearUnreadable(prisma, { apply = false, adminEmail, log = console.log } = {}) {
  const admin = adminEmail
    ? await prisma.user.findUnique({ where: { email: adminEmail.toLowerCase() }, select: { id: true, role: true } })
    : null;
  if (!admin || admin.role !== 'ADMIN') throw new Error('Pass --as <email of an ADMIN account>; the cleanup is audited under it.');

  const totals = { cleared: 0, wouldClear: 0, patientFieldsUnreadable: 0 };

  for await (const row of rows(prisma, 'patient', ENCRYPTED_COLUMNS.patient)) {
    for (const column of ENCRYPTED_COLUMNS.patient) {
      const why = unreadable(row[column]);
      if (!why) continue;
      totals.patientFieldsUnreadable++;
      log(`NOT TOUCHED patient ${row.id} ${column}: ${why}`);
    }
  }

  for await (const row of rows(prisma, 'appointment', ['reasonEnc'])) {
    const why = unreadable(row.reasonEnc);
    if (!why) continue;
    if (!apply) {
      totals.wouldClear++;
      log(`[dry run] would clear reason on appointment ${row.id}: ${why}`);
      continue;
    }
    await auditedTransaction(async (tx, auditTx) => {
      // Only if it is still the same unreadable value (nobody re-typed it meanwhile).
      const { count } = await tx.appointment.updateMany({
        where: { id: row.id, reasonEnc: row.reasonEnc },
        data: { reasonEnc: null },
      });
      if (count === 0) return;
      totals.cleared++;
      await auditTx({
        userId: admin.id,
        action: 'UPDATE',
        patientId: row.patientId,
        fieldsAccessed: ['appointment.reason'],
        detail: `cleared unreadable scheduling reason on appointment ${row.id} (${why}); key retired before re-encryption`,
      });
    });
    log(`cleared reason on appointment ${row.id}`);
  }

  log(apply
    ? `Cleared ${totals.cleared} unreadable appointment reason(s).`
    : `Would clear ${totals.wouldClear} unreadable appointment reason(s). Re-run with --apply to write.`);
  if (totals.patientFieldsUnreadable) {
    log(`${totals.patientFieldsUnreadable} unreadable patient field(s) listed above were left alone on purpose.`);
  }
  return totals;
}

if (require.main === module) {
  const prisma = require('../src/lib/prisma');
  const i = process.argv.indexOf('--as');
  clearUnreadable(prisma, { apply: process.argv.includes('--apply'), adminEmail: i > -1 ? process.argv[i + 1] : null })
    .catch((err) => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}

module.exports = { clearUnreadable };
