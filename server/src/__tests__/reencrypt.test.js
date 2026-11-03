// The key-rotation script: covers every encrypted column, verifies before writing,
// and never overwrites a value that changed while it ran.
const fs = require('fs');
const path = require('path');
const { reencrypt, ENCRYPTED_COLUMNS } = require('../../scripts/reencrypt-to-latest');
const { encryptField, decryptField, storedVersion } = require('../lib/crypto');

const V2 = 'a'.repeat(64);
afterEach(() => { delete process.env.FIELD_ENCRYPTION_KEY_V2; });

// Tiny in-memory stand-in for the two Prisma models the script touches.
function fakeDb(tables) {
  const model = (rows) => ({
    findMany: async ({ take, cursor }) => {
      const sorted = [...rows].sort((a, b) => a.id.localeCompare(b.id));
      const start = cursor ? sorted.findIndex((r) => r.id === cursor.id) + 1 : 0;
      return sorted.slice(start, start + take).map((r) => ({ ...r }));
    },
    updateMany: async ({ where, data }) => {
      const row = rows.find((r) => Object.entries(where).every(([k, v]) => r[k] === v));
      if (!row) return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    },
  });
  return { patient: model(tables.patient), appointment: model(tables.appointment) };
}

test('every *Enc column in schema.prisma is covered, so no encrypted field is left on a retired key', () => {
  const schema = fs.readFileSync(path.join(__dirname, '../../prisma/schema.prisma'), 'utf8');
  const found = {};
  let current = null;
  for (const line of schema.split('\n')) {
    const m = line.match(/^model (\w+)/);
    if (m) current = m[1][0].toLowerCase() + m[1].slice(1);
    const c = line.match(/^\s+(\w+Enc)\s/);
    if (c) (found[current] ||= []).push(c[1]);
  }
  expect(found).toEqual(ENCRYPTED_COLUMNS);
});

test('patient fields AND appointment reasons move to the newest key, then it reports safe to retire', async () => {
  const patient = [{ id: 'p1', ssnEnc: encryptField('900-11-0001'), diagnosisEnc: null, medicationHistoryEnc: encryptField('meds') }];
  const appointment = [{ id: 'a1', reasonEnc: encryptField('follow-up') }];
  process.env.FIELD_ENCRYPTION_KEY_V2 = V2;
  const lines = [];
  const totals = await reencrypt(fakeDb({ patient, appointment }), { apply: true, log: (l) => lines.push(l) });

  expect(storedVersion(patient[0].ssnEnc)).toBe(2);
  expect(storedVersion(appointment[0].reasonEnc)).toBe(2);
  expect(decryptField(appointment[0].reasonEnc)).toBe('follow-up');
  expect(totals.rewritten).toBe(3);
  expect(lines.at(-1)).toBe('Safe to remove older keys: yes');
});

test('dry run writes nothing and says it is not yet safe', async () => {
  const appointment = [{ id: 'a1', reasonEnc: encryptField('follow-up') }];
  const before = appointment[0].reasonEnc;
  process.env.FIELD_ENCRYPTION_KEY_V2 = V2;
  const lines = [];
  await reencrypt(fakeDb({ patient: [], appointment }), { log: (l) => lines.push(l) });
  expect(appointment[0].reasonEnc).toBe(before);
  expect(lines.at(-1)).toBe('Safe to remove older keys: no');
});

test('a value edited while the script runs is not overwritten', async () => {
  const patient = [{ id: 'p1', ssnEnc: encryptField('900-11-0001'), diagnosisEnc: null, medicationHistoryEnc: null }];
  process.env.FIELD_ENCRYPTION_KEY_V2 = V2;
  const db = fakeDb({ patient, appointment: [] });
  const realFind = db.patient.findMany;
  db.patient.findMany = async (args) => {
    const rows = await realFind(args);
    patient[0].ssnEnc = encryptField('900-22-0002'); // the app saves a new SSN mid-run
    return rows;
  };
  const lines = [];
  const totals = await reencrypt(db, { apply: true, log: (l) => lines.push(l) });
  expect(decryptField(patient[0].ssnEnc)).toBe('900-22-0002');
  expect(totals.changedUnderUs).toBe(1);
  expect(lines.at(-1)).toBe('Safe to remove older keys: no');
});

test('reads in batches rather than loading every row', async () => {
  const appointment = Array.from({ length: 450 }, (_, i) => ({ id: `a${String(i).padStart(3, '0')}`, reasonEnc: encryptField('r') }));
  process.env.FIELD_ENCRYPTION_KEY_V2 = V2;
  const db = fakeDb({ patient: [], appointment });
  const spy = jest.spyOn(db.appointment, 'findMany');
  const totals = await reencrypt(db, { apply: true, log: () => {} });
  expect(spy).toHaveBeenCalledTimes(3);
  expect(spy.mock.calls.every(([a]) => a.take === 200)).toBe(true);
  expect(totals.rewritten).toBe(450);
});
