// Every role against every route. The README's permission table, as a test: a role is
// either let through (anything but 401/403) or refused with 403 AND a DENIED audit row.
// No route may be reachable without a token.

jest.mock('../lib/prisma', () => {
  const { encryptField } = require('../lib/crypto');
  const patient = { id: 'p1', firstName: 'Jane', lastName: 'Doe', dob: new Date('1990-01-01'), phone: '555-0100',
    ssnEnc: encryptField('900-11-0001'), diagnosisEnc: null, medicationHistoryEnc: null };
  const appt = { id: 'a1', patientId: 'p1', providerId: null, provider: null, visitType: 'FOLLOW_UP', reasonEnc: null,
    startsAt: new Date('2027-01-01T15:00:00Z'), durationMinutes: 30, status: 'SCHEDULED' };
  const fn = (v) => jest.fn(async () => (typeof v === 'function' ? v() : v));
  return {
    $transaction: jest.fn(function (cb) { return cb(this); }),
    patient: { findMany: fn([]), count: fn(0), findUnique: fn(patient), create: fn(patient), update: fn(patient), delete: fn({}) },
    appointment: { findMany: fn([]), findUnique: fn(() => ({ ...appt })), create: fn(appt), update: fn(appt) },
    breakGlassGrant: { findFirst: fn(null), create: fn({ id: 'g1', reason: 'r', expiresAt: new Date() }), deleteMany: fn({ count: 0 }) },
    user: { findMany: fn([]), findUnique: fn({ id: 'u2', email: 'x@demo.clinic', role: 'PROVIDER', failedAttempts: 0, lockedUntil: null }), update: fn({}) },
    auditLog: { create: fn({}), findFirst: fn(null), findUnique: fn(null), findMany: fn([]), count: fn(0) },
  };
});

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../app');
const prisma = require('../lib/prisma');

const A = 'ADMIN', P = 'PROVIDER', F = 'FRONT_DESK';
const ALL = [A, P, F];
const booking = { patientId: 'p1', visitType: 'FOLLOW_UP', startsAt: '2027-02-01T15:00:00Z' };

// [method, path, body, roles allowed]
const MATRIX = [
  ['get', '/api/patients', null, ALL],
  ['get', '/api/patients/p1', null, ALL],
  ['post', '/api/patients', { firstName: 'A', lastName: 'B', dob: '1990-01-01', phone: '555-0100' }, [A, F]],
  ['put', '/api/patients/p1', { phone: '555-0199' }, [A, F]],
  ['put', '/api/patients/p1', { ssn: '900-11-0002' }, [A, F]],
  ['put', '/api/patients/p1', { diagnosis: 'x' }, [A, P]],
  ['put', '/api/patients/p1', { medicationHistory: 'x' }, [A, P]],
  ['delete', '/api/patients/p1', null, [A]],
  ['post', '/api/patients/p1/break-glass', { reason: 'patient unresponsive in ER' }, ALL],
  ['get', '/api/appointments?patientId=p1', null, ALL],
  ['post', '/api/appointments', booking, [A, F]],
  ['put', '/api/appointments/a1', { durationMinutes: 45 }, [A, F]],
  ['patch', '/api/appointments/a1/status', { status: 'CHECKED_IN' }, ALL],
  ['patch', '/api/appointments/a1/status', { status: 'CANCELLED' }, [A, F]],
  ['get', '/api/audit', null, [A]],
  ['get', '/api/audit/verify', null, [A]],
  ['get', '/api/audit/anomalies', null, [A]],
  ['get', '/api/audit/export', null, [A]],
  ['get', '/api/users', null, [A]],
  ['post', '/api/users/u2/unlock', null, [A]],
];

const token = (role) => jwt.sign({ sub: `${role}-id`, role, email: 'x@demo.clinic', name: role }, process.env.JWT_SECRET);
beforeEach(() => prisma.auditLog.create.mockClear());

const cases = MATRIX.flatMap(([m, path, body, allowed]) =>
  ALL.map((role) => [`${role} ${m.toUpperCase()} ${path} ${body ? JSON.stringify(body) : ''}`, m, path, body, role, allowed.includes(role)]));

test.each(cases)('%s', async (_, method, path, body, role, allowed) => {
  let req = request(app)[method](path).set('Authorization', `Bearer ${token(role)}`);
  if (body) req = req.send(body);
  const res = await req;
  const denied = prisma.auditLog.create.mock.calls.some(([a]) => a.data.action === 'DENIED');
  if (allowed) {
    expect([401, 403]).not.toContain(res.status);
    expect(res.status).toBeLessThan(500);
    expect(denied).toBe(false);
  } else {
    expect(res.status).toBe(403);
    expect(denied).toBe(true);
  }
});

test.each(MATRIX.map(([m, path]) => [m, path]))('no token: %s %s is 401', async (method, path) => {
  const res = await request(app)[method](path);
  expect(res.status).toBe(401);
});
