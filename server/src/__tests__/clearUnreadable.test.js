// Cleanup for values encrypted under a retired key: only appointment reasons are
// cleared, each with an audit row; clinical fields are reported, never touched.
jest.mock('../lib/prisma', () => ({
  $transaction: jest.fn(function (fn) { return fn(this); }),
  user: { findUnique: jest.fn() },
  patient: { findMany: jest.fn() },
  appointment: { findMany: jest.fn(), updateMany: jest.fn() },
  auditLog: { create: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn() },
}));

const prisma = require('../lib/prisma');
const { encryptField } = require('../lib/crypto');
const { clearUnreadable } = require('../../scripts/clear-unreadable-reasons');

const LOST = 'v2:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAA==:AAAA'; // no V2 key in the test env

beforeEach(() => {
  jest.clearAllMocks();
  prisma.user.findUnique.mockResolvedValue({ id: 'admin-1', role: 'ADMIN' });
  prisma.patient.findMany.mockResolvedValue([{ id: 'p1', ssnEnc: LOST, diagnosisEnc: encryptField('ok'), medicationHistoryEnc: null }]);
  prisma.appointment.findMany.mockResolvedValue([
    { id: 'a-lost', patientId: 'p1', reasonEnc: LOST },
    { id: 'a-fine', patientId: 'p1', reasonEnc: encryptField('follow-up') },
  ]);
  prisma.appointment.updateMany.mockResolvedValue({ count: 1 });
  prisma.auditLog.findFirst.mockResolvedValue(null);
  prisma.auditLog.findUnique.mockResolvedValue(null);
  prisma.auditLog.create.mockResolvedValue({});
});

test('dry run changes nothing and says what it would clear', async () => {
  const lines = [];
  const t = await clearUnreadable(prisma, { adminEmail: 'admin@demo.clinic', log: (l) => lines.push(l) });
  expect(t.wouldClear).toBe(1);
  expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
  expect(prisma.auditLog.create).not.toHaveBeenCalled();
  expect(lines.some((l) => l.includes('NOT TOUCHED patient p1 ssnEnc'))).toBe(true);
});

test('apply clears only the unreadable reason, guarded by its old value, with an audit row', async () => {
  const t = await clearUnreadable(prisma, { apply: true, adminEmail: 'admin@demo.clinic', log: () => {} });
  expect(t.cleared).toBe(1);
  expect(prisma.appointment.updateMany).toHaveBeenCalledTimes(1);
  expect(prisma.appointment.updateMany).toHaveBeenCalledWith({
    where: { id: 'a-lost', reasonEnc: LOST }, data: { reasonEnc: null },
  });
  const row = prisma.auditLog.create.mock.calls[0][0].data;
  expect(row).toMatchObject({ userId: 'admin-1', action: 'UPDATE', patientId: 'p1', fieldsAccessed: ['appointment.reason'] });
  expect(row.detail).toMatch(/No key available for version 2/);
  expect(t.patientFieldsUnreadable).toBe(1);
});

test('refuses to run without an admin to audit under', async () => {
  prisma.user.findUnique.mockResolvedValue({ id: 'x', role: 'FRONT_DESK' });
  await expect(clearUnreadable(prisma, { apply: true, adminEmail: 'frontdesk@demo.clinic', log: () => {} }))
    .rejects.toThrow(/ADMIN/);
  expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
});
