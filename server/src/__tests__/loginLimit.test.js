// The login limiter counts failures only. Its own file so the in-memory limiter starts empty.
jest.mock('../lib/prisma', () => ({
  user: { findUnique: jest.fn(), update: jest.fn() },
  auditLog: { create: jest.fn(), findFirst: jest.fn() },
}));

const request = require('supertest');
const bcrypt = require('bcrypt');
const app = require('../app');
const prisma = require('../lib/prisma');

const user = {
  id: 'u1', email: 'frontdesk@demo.clinic', passwordHash: bcrypt.hashSync('Right1!', 4),
  name: 'Front Desk', role: 'FRONT_DESK', failedAttempts: 0, lockedUntil: null,
};

beforeEach(() => {
  prisma.user.findUnique.mockResolvedValue(user);
  prisma.user.update.mockResolvedValue({ failedAttempts: 1 });
  prisma.auditLog.findFirst.mockResolvedValue(null);
  prisma.auditLog.create.mockResolvedValue({});
});

const login = (password) => request(app).post('/api/auth/login').send({ email: user.email, password });

test('successful sign-ins from one IP do not use up the limit, failures do', async () => {
  for (let i = 0; i < 12; i++) expect((await login('Right1!')).status).toBe(200);
  for (let i = 0; i < 10; i++) expect((await login('wrong')).status).toBe(401);
  const blocked = await login('Right1!');
  expect(blocked.status).toBe(429);
  expect(blocked.body.error).toMatch(/too many/i);
});
