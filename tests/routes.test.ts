import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock, redisState } = vi.hoisted(() => {
  const fnProxy = () =>
    new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, {
      get: (t, k: string) => (t[k] ??= vi.fn()),
    });
  const models: Record<string, unknown> = {};
  const prismaMock = new Proxy(models as Record<string, Record<string, ReturnType<typeof vi.fn>>>, {
    // $transaction etc. are functions; models are objects of auto-created vi.fn methods.
    get: (t, k: string) => (t[k] ??= (k.startsWith('$') ? vi.fn() : fnProxy()) as never),
  });
  return { prismaMock, redisState: { revoked: new Set<string>() } };
});

vi.mock('../src/lib/prisma.js', () => ({ prisma: prismaMock }));
vi.mock('../src/lib/redis.js', () => ({
  redis: {
    exists: vi.fn(async (key: string) => (redisState.revoked.has(key.replace('revoked_jti:', '')) ? 1 : 0)),
    set: vi.fn(async () => 'OK'),
  },
  isRedisReady: () => true,
  connectRedis: vi.fn(),
  cacheGet: vi.fn(async () => null),
  cacheSet: vi.fn(async () => undefined),
  cacheDel: vi.fn(async () => undefined),
}));
const sendTokenLink = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/mailer.js', () => ({ sendTokenLink }));
vi.mock('../src/middlewares/rateLimit.js', () => {
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return {
    apiLimiter: pass,
    authIpLimiter: pass,
    rateLimit: () => pass,
    createLimiter: () => ({}),
    consumeOrThrow: vi.fn(async () => undefined),
  };
});

const { createApp } = await import('../src/app.js');
const { signAccessToken } = await import('../src/lib/jwt.js');
const { hashPassword } = await import('../src/lib/password.js');

const app = createApp();
const USER_ID = '11111111-1111-4111-8111-111111111111';
const BOARD_ID = '22222222-2222-4222-8222-222222222222';
const WS_ID = '33333333-3333-4333-8333-333333333333';

const baseUser = {
  id: USER_ID,
  fullName: 'Test User',
  email: 'test@taskboard.local',
  avatarKey: null,
  systemRole: 'USER',
  tokenVersion: 0,
  isActive: true,
  emailVerified: true,
  failedLogins: 0,
  lockedUntil: null,
  updatedAt: new Date(0),
};

const bearer = (u = baseUser) => `Bearer ${signAccessToken(u).token}`;

function expectError(res: request.Response, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(res.body).toHaveProperty('error');
  expect(res.body.error.code).toBe(code);
  expect(typeof res.body.error.message).toBe('string');
  expect(res.body).not.toHaveProperty('data');
}

beforeEach(() => {
  for (const model of Object.values(prismaMock) as unknown[]) {
    if (typeof model === 'function') (model as ReturnType<typeof vi.fn>).mockReset();
    else for (const fn of Object.values(model as Record<string, ReturnType<typeof vi.fn>>)) fn.mockReset();
  }
  redisState.revoked.clear();
  sendTokenLink.mockReset();
  prismaMock.user.findUnique.mockResolvedValue({ tokenVersion: 0, isActive: true, systemRole: 'USER' });
});

describe('auth middleware', () => {
  it('401 UNAUTHORIZED without token', async () => {
    expectError(await request(app).get('/api/workspaces'), 401, 'UNAUTHORIZED');
  });

  it('401 TOKEN_EXPIRED for an expired token', async () => {
    const expired = jwt.sign({ tv: 0 }, process.env.JWT_SECRET!, {
      algorithm: 'HS256',
      subject: USER_ID,
      jwtid: 'j',
      issuer: 'taskboard-api',
      audience: 'taskboard-web',
      expiresIn: -120,
    });
    expectError(await request(app).get('/api/workspaces').set('Authorization', `Bearer ${expired}`), 401, 'TOKEN_EXPIRED');
  });

  it('401 TOKEN_INVALID when token_version changed', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ tokenVersion: 5, isActive: true, systemRole: 'USER' });
    expectError(await request(app).get('/api/workspaces').set('Authorization', bearer()), 401, 'TOKEN_INVALID');
  });

  it('401 TOKEN_INVALID for a blacklisted jti', async () => {
    const { token, jti } = signAccessToken(baseUser);
    redisState.revoked.add(jti);
    expectError(await request(app).get('/api/workspaces').set('Authorization', `Bearer ${token}`), 401, 'TOKEN_INVALID');
  });

  it('403 ACCOUNT_DISABLED for inactive users', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ tokenVersion: 0, isActive: false, systemRole: 'USER' });
    expectError(await request(app).get('/api/workspaces').set('Authorization', bearer()), 403, 'ACCOUNT_DISABLED');
  });

  it('403 for non super admin on /admin', async () => {
    expectError(await request(app).get('/api/admin/stats').set('Authorization', bearer()), 403, 'FORBIDDEN');
  });

  it('admin stats for SUPER_ADMIN', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ tokenVersion: 0, isActive: true, systemRole: 'SUPER_ADMIN' });
    prismaMock.user.count.mockResolvedValue(2);
    prismaMock.workspace.count.mockResolvedValue(1);
    prismaMock.board.count.mockResolvedValue(1);
    prismaMock.card.count.mockResolvedValue(3);
    const res = await request(app).get('/api/admin/stats').set('Authorization', bearer({ ...baseUser, systemRole: 'SUPER_ADMIN' }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { users: 2, workspaces: 1, boards: 1, cards: 3 } });
  });
});

describe('board permissions', () => {
  beforeEach(() => {
    prismaMock.board.findUnique.mockResolvedValue({ id: BOARD_ID, workspaceId: WS_ID });
    prismaMock.boardMember.findUnique.mockResolvedValue(null);
  });

  it('403 for non member on board write', async () => {
    prismaMock.workspaceMember.findUnique.mockResolvedValue(null);
    const res = await request(app).post(`/api/boards/${BOARD_ID}/lists`).set('Authorization', bearer()).send({ name: 'X' });
    expectError(res, 403, 'FORBIDDEN');
    expect(prismaMock.list.create).not.toHaveBeenCalled();
  });

  it('403 for plain member on board-admin action', async () => {
    prismaMock.workspaceMember.findUnique.mockResolvedValue({ role: 'MEMBER' });
    const res = await request(app).patch(`/api/boards/${BOARD_ID}`).set('Authorization', bearer()).send({ name: 'New' });
    expectError(res, 403, 'FORBIDDEN');
  });

  it('workspace ADMIN can update board', async () => {
    prismaMock.workspaceMember.findUnique.mockResolvedValue({ role: 'ADMIN' });
    prismaMock.board.update.mockResolvedValue({ id: BOARD_ID, workspaceId: WS_ID, name: 'New', description: null, background: null, isArchived: false });
    const res = await request(app).patch(`/api/boards/${BOARD_ID}`).set('Authorization', bearer()).send({ name: 'New' });
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('New');
  });

  it('404 for unknown / malformed ids', async () => {
    expectError(await request(app).get('/api/boards/not-a-uuid').set('Authorization', bearer()), 404, 'NOT_FOUND');
    prismaMock.board.findUnique.mockResolvedValue(null);
    expectError(await request(app).get(`/api/boards/${BOARD_ID}`).set('Authorization', bearer()), 404, 'NOT_FOUND');
  });

  it('400 VALIDATION_ERROR on bad list body for a member', async () => {
    prismaMock.workspaceMember.findUnique.mockResolvedValue({ role: 'MEMBER' });
    const res = await request(app).post(`/api/boards/${BOARD_ID}/lists`).set('Authorization', bearer()).send({ name: '' });
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(res.body.error.details).toBeDefined();
  });

  it('member can create a list appended last', async () => {
    prismaMock.workspaceMember.findUnique.mockResolvedValue({ role: 'MEMBER' });
    prismaMock.list.findFirst.mockResolvedValue({ position: 'a1' });
    prismaMock.list.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: 'L',
      isDone: false,
      ...data,
    }));
    const res = await request(app).post(`/api/boards/${BOARD_ID}/lists`).set('Authorization', bearer()).send({ name: 'QA' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'QA', boardId: BOARD_ID, cards: [] });
    expect(res.body.data.position > 'a1').toBe(true);
  });
});

describe('archive and restore', () => {
  const ID = '44444444-4444-4444-8444-444444444444';
  const asRole = (role: string | null) => {
    prismaMock.board.findUnique.mockResolvedValue({ id: BOARD_ID, workspaceId: WS_ID });
    prismaMock.workspaceMember.findUnique.mockResolvedValue(role && { role });
    prismaMock.boardMember.findUnique.mockResolvedValue(null);
  };
  const patch = (path: string, isArchived: boolean) =>
    request(app).patch(path).set('Authorization', bearer()).send({ isArchived });
  const mockCard = (isArchived: boolean, listArchived: boolean) => {
    prismaMock.card.findUnique.mockResolvedValue({ id: ID, list: { boardId: BOARD_ID } });
    prismaMock.card.findUniqueOrThrow.mockResolvedValue({
      id: ID, listId: ID, title: 'C', position: 'a0', dueDate: null, priority: 'LOW', description: null,
      isArchived, list: { isArchived: listArchived },
      labels: [], members: [], checklists: [], _count: { comments: 0, attachments: 0 },
    });
  };

  it('403 listing archived items for non member', async () => {
    asRole(null);
    expectError(await request(app).get(`/api/boards/${BOARD_ID}/archived`).set('Authorization', bearer()), 403, 'FORBIDDEN');
  });

  it('member lists archived lists and cards', async () => {
    asRole('MEMBER');
    prismaMock.list.findMany.mockResolvedValue([{ id: ID, name: 'L', _count: { cards: 2 } }]);
    prismaMock.card.findMany.mockResolvedValue([]);
    const res = await request(app).get(`/api/boards/${BOARD_ID}/archived`).set('Authorization', bearer());
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ lists: [{ id: ID, name: 'L', cardCount: 2 }], cards: [] });
  });

  it('restoring a card appends it after every sibling', async () => {
    asRole('MEMBER');
    mockCard(true, false);
    prismaMock.card.findMany.mockResolvedValue([{ position: 'a2' }, { position: 'a0' }]);
    expect((await patch(`/api/cards/${ID}/archive`, false)).status).toBe(200);
    expect(prismaMock.card.update).toHaveBeenCalledWith({ where: { id: ID }, data: { isArchived: false, position: 'a3' } });
  });

  it('409 restoring a card whose list is archived', async () => {
    asRole('MEMBER');
    mockCard(true, true);
    expectError(await patch(`/api/cards/${ID}/archive`, false), 409, 'CONFLICT');
    expect(prismaMock.card.update).not.toHaveBeenCalled();
  });

  it('restoring an active card does not move it', async () => {
    asRole('MEMBER');
    mockCard(false, false);
    expect((await patch(`/api/cards/${ID}/archive`, false)).status).toBe(200);
    expect(prismaMock.card.update).not.toHaveBeenCalled();
  });

  it('restoring a list appends it last', async () => {
    asRole('MEMBER');
    prismaMock.list.findUnique.mockResolvedValue({ boardId: BOARD_ID });
    prismaMock.list.findUniqueOrThrow.mockResolvedValue({ isArchived: true });
    prismaMock.list.findMany.mockResolvedValue([{ position: 'a0' }, { position: 'a1' }]);
    prismaMock.list.update.mockResolvedValue({ id: ID, boardId: BOARD_ID, name: 'L', position: 'a2', isDone: false });
    expect((await patch(`/api/lists/${ID}/archive`, false)).status).toBe(200);
    expect(prismaMock.list.update).toHaveBeenCalledWith({ where: { id: ID }, data: { isArchived: false, position: 'a2' } });
  });
});

describe('validation + envelopes', () => {
  it('400 on invalid workspace body', async () => {
    expectError(await request(app).post('/api/workspaces').set('Authorization', bearer()).send({}), 400, 'VALIDATION_ERROR');
  });

  it('400 on malformed JSON', async () => {
    const res = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{bad');
    expectError(res, 400, 'VALIDATION_ERROR');
  });

  it('404 envelope for unknown non-api route', async () => {
    expectError(await request(app).get('/nope'), 404, 'NOT_FOUND');
  });

  it('health is public', async () => {
    const res = await request(app).get('/api/health');
    expect(res.body).toEqual({ data: { status: 'ok' } });
  });
});

describe('auth routes', () => {
  it('login unknown email -> INVALID_CREDENTIALS', async () => {
    prismaMock.user.findUnique.mockResolvedValue(null);
    const res = await request(app).post('/api/auth/login').send({ email: 'nobody@x.com', password: 'whatever1' });
    expectError(res, 401, 'INVALID_CREDENTIALS');
  });

  it('login success sets refresh cookie with correct attributes', async () => {
    const passwordHash = await hashPassword('Demo@12345');
    prismaMock.user.findUnique.mockResolvedValue({ ...baseUser, passwordHash });
    prismaMock.user.update.mockResolvedValue({ ...baseUser, passwordHash });
    prismaMock.refreshToken.create.mockResolvedValue({});
    const res = await request(app).post('/api/auth/login').send({ email: 'TEST@taskboard.local', password: 'Demo@12345' });
    expect(res.status).toBe(200);
    expect(typeof res.body.data.accessToken).toBe('string');
    expect(res.body.data.user).toEqual({
      id: USER_ID,
      fullName: 'Test User',
      email: 'test@taskboard.local',
      avatarUrl: null,
      systemRole: 'USER',
    });
    const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? [])[0];
    expect(cookie).toMatch(/^rt=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Path=\/api\/auth/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Max-Age=604800/);
    expect(cookie).not.toMatch(/Secure/);
  });

  it('login wrong password increments failures, locks at threshold', async () => {
    const passwordHash = await hashPassword('Right@123');
    prismaMock.user.findUnique.mockResolvedValue({ ...baseUser, passwordHash, failedLogins: 4 });
    prismaMock.user.update.mockResolvedValue({});
    const res = await request(app).post('/api/auth/login').send({ email: 'test@taskboard.local', password: 'Wrong@123' });
    expectError(res, 401, 'INVALID_CREDENTIALS');
    const data = prismaMock.user.update.mock.calls[0][0].data;
    expect(data.lockedUntil).toBeInstanceOf(Date);
  });

  it('login while locked -> LOCKED_OUT', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ ...baseUser, passwordHash: 'x', lockedUntil: new Date(Date.now() + 60_000) });
    expectError(await request(app).post('/api/auth/login').send({ email: 'test@taskboard.local', password: 'x' }), 423, 'LOCKED_OUT');
  });

  it('renew without cookie -> 401', async () => {
    expectError(await request(app).post('/api/auth/renew'), 401, 'UNAUTHORIZED');
  });

  it('renew with a reused token -> REUSE_DETECTED and revokes everything', async () => {
    prismaMock.refreshToken.findFirst
      .mockResolvedValueOnce({ id: 'r1', userId: USER_ID, familyId: 'f', used: true, createdAt: new Date(Date.now() - 3600_000), expiresAt: new Date(Date.now() + 3600_000) })
      .mockResolvedValueOnce(null);
    prismaMock.$transaction.mockResolvedValue([]);
    const res = await request(app).post('/api/auth/renew').set('Cookie', 'rt=stolen');
    expectError(res, 401, 'REUSE_DETECTED');
    expect(prismaMock.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { userId: USER_ID } });
    expect(prismaMock.user.update).toHaveBeenCalledWith({ where: { id: USER_ID }, data: { tokenVersion: { increment: 1 } } });
    expect(String(res.headers['set-cookie'])).toMatch(/rt=;/);
  });

  it('renew rotates a valid token in the same family', async () => {
    prismaMock.refreshToken.findFirst.mockResolvedValue({ id: 'r1', userId: USER_ID, familyId: 'fam', used: false, createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) });
    prismaMock.refreshToken.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.user.findUnique.mockResolvedValue({ ...baseUser });
    prismaMock.refreshToken.create.mockResolvedValue({});
    const res = await request(app).post('/api/auth/renew').set('Cookie', 'rt=good');
    expect(res.status).toBe(200);
    expect(prismaMock.refreshToken.updateMany).toHaveBeenCalledWith({ where: { id: 'r1', used: false }, data: { used: true } });
    expect(prismaMock.refreshToken.create.mock.calls[0][0].data.familyId).toBe('fam');
  });

  it('logout returns 204 and clears cookie', async () => {
    prismaMock.refreshToken.findFirst.mockResolvedValue(null);
    const res = await request(app).post('/api/auth/logout').set('Authorization', bearer()).set('Cookie', 'rt=x');
    expect(res.status).toBe(204);
    expect(String(res.headers['set-cookie'])).toMatch(/rt=;/);
  });

  it('register is generic even if email exists', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ id: USER_ID });
    const res = await request(app).post('/api/auth/register').send({ fullName: 'A', email: 'test@taskboard.local', password: '12345678' });
    expect(res.status).toBe(201);
    expect(res.body.data.message).toBeTypeOf('string');
    expect(prismaMock.user.create).not.toHaveBeenCalled();
  });
});

describe('forgot password email', () => {
  const forgot = () => request(app).post('/api/auth/forgot-password').send({ email: baseUser.email });

  it('emails a reset token whose hash is stored', async () => {
    prismaMock.user.findUnique.mockResolvedValue(baseUser);
    expect((await forgot()).status).toBe(200);
    expect(sendTokenLink).toHaveBeenCalledWith('resetPassword', baseUser.email, expect.any(String));
    const { sha256 } = await import('../src/modules/auth/auth.service.js');
    expect(prismaMock.authToken.create.mock.calls[0][0].data.tokenHash).toBe(sha256(sendTokenLink.mock.calls[0][2]));
  });

  it('sends nothing for an unknown email but answers the same', async () => {
    prismaMock.user.findUnique.mockResolvedValue(baseUser);
    const known = await forgot();
    sendTokenLink.mockReset();
    prismaMock.user.findUnique.mockResolvedValue(null);
    const unknown = await forgot();
    expect(unknown.status).toBe(known.status);
    expect(unknown.body).toEqual(known.body);
    expect(sendTokenLink).not.toHaveBeenCalled();
  });
});

describe('recent cards', () => {
  it('keeps the activity order and drops cards that vanished', async () => {
    const card = (id: string) => ({ id, title: id, dueDate: null, list: { name: 'L', isDone: false, board: { id: BOARD_ID, name: 'B', background: null } } });
    prismaMock.activityLog.groupBy.mockResolvedValue([{ cardId: 'b' }, { cardId: 'gone' }, { cardId: 'a' }]);
    prismaMock.card.findMany.mockResolvedValue([card('a'), card('b')]);
    const res = await request(app).get('/api/users/me/recent-cards').set('Authorization', bearer());
    expect(res.status).toBe(200);
    expect(res.body.data.map((c: { id: string }) => c.id)).toEqual(['b', 'a']);
    expect(res.body.data[0]).toEqual({ id: 'b', title: 'b', dueDate: null, list: { name: 'L', isDone: false }, board: { id: BOARD_ID, name: 'B', background: null } });
  });
});

describe('comments ownership', () => {
  it('403 when editing someone else comment', async () => {
    const commentId = '44444444-4444-4444-8444-444444444444';
    prismaMock.comment.findUnique
      .mockResolvedValueOnce({ card: { list: { boardId: BOARD_ID } } })
      .mockResolvedValueOnce({ userId: 'someone-else' });
    prismaMock.board.findUnique.mockResolvedValue({ id: BOARD_ID, workspaceId: WS_ID });
    prismaMock.workspaceMember.findUnique.mockResolvedValue({ role: 'OWNER' });
    prismaMock.boardMember.findUnique.mockResolvedValue(null);
    const res = await request(app).patch(`/api/comments/${commentId}`).set('Authorization', bearer()).send({ content: 'hi' });
    expectError(res, 403, 'FORBIDDEN');
  });
});
