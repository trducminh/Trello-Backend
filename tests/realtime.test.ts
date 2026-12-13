import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock } = vi.hoisted(() => {
  const model = () =>
    new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, { get: (t, k: string) => (t[k] ??= vi.fn()) });
  const prismaMock = new Proxy({} as Record<string, Record<string, ReturnType<typeof vi.fn>>>, {
    get: (t, k: string) => (t[k] ??= (k.startsWith('$') ? vi.fn() : model()) as never),
  });
  return { prismaMock };
});

vi.mock('../src/lib/prisma.js', () => ({ prisma: prismaMock }));
vi.mock('../src/lib/redis.js', () => ({
  redis: { exists: async () => 0 },
  isRedisReady: () => true,
  cacheGet: async () => null,
  cacheSet: async () => undefined,
  cacheDel: async () => undefined,
}));
vi.mock('../src/middlewares/rateLimit.js', () => {
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return { apiLimiter: pass, authIpLimiter: pass, rateLimit: () => pass, createLimiter: () => ({}), consumeOrThrow: vi.fn() };
});

const { createApp } = await import('../src/app.js');
const { signAccessToken } = await import('../src/lib/jwt.js');
const { closeRealtime, disconnectUser, initRealtime } = await import('../src/lib/realtime.js');
const { notificationsService } = await import('../src/modules/notifications/notifications.service.js');

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const OUTSIDER = '33333333-3333-4333-8333-333333333333';
const BOARD = '44444444-4444-4444-8444-444444444444';
const WS = '55555555-5555-4555-8555-555555555555';
const CARD = '66666666-6666-4666-8666-666666666666';

const tokenOf = (id: string) => signAccessToken({ id, tokenVersion: 0, systemRole: 'USER' }).token;
const user = (id: string) => ({ id, fullName: id, email: 'x@x.com', avatarKey: null, systemRole: 'USER', updatedAt: new Date(0) });

let server: Server;
let url: string;
const sockets: Socket[] = [];

const open = (token?: string) => {
  const s = connect(url, { path: '/api/socket.io', transports: ['websocket'], auth: { token }, reconnection: false });
  sockets.push(s);
  return s;
};
const once = <T>(s: Socket, event: string) => new Promise<T>((resolve) => s.once(event, resolve));
const online = async (id: string) => {
  const s = open(tokenOf(id));
  await once(s, 'connect');
  return s;
};

beforeAll(async () => {
  server = createServer(createApp());
  initRealtime(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => sockets.splice(0).forEach((s) => s.disconnect()));
afterAll(async () => {
  closeRealtime();
  await new Promise((r) => server.close(r));
});

beforeEach(() => {
  vi.resetAllMocks();
  prismaMock.user.findUnique.mockResolvedValue({ tokenVersion: 0, isActive: true, systemRole: 'USER' });
  prismaMock.board.findUnique.mockResolvedValue({ id: BOARD, workspaceId: WS });
  prismaMock.workspaceMember.findUnique.mockImplementation(async ({ where }) =>
    where.workspaceId_userId.userId === OUTSIDER ? null : { role: 'MEMBER' },
  );
});

describe('handshake', () => {
  it.each([
    [undefined, 'UNAUTHORIZED'],
    ['garbage', 'TOKEN_INVALID'],
  ])('rejects token %s with %s', async (token, code) => {
    expect((await once<Error>(open(token), 'connect_error')).message).toBe(code);
  });

  it('rejects a revoked token version', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ tokenVersion: 3, isActive: true, systemRole: 'USER' });
    expect((await once<Error>(open(tokenOf(ALICE)), 'connect_error')).message).toBe('TOKEN_INVALID');
  });
});

describe('boards', () => {
  it('only lets board members join', async () => {
    const bob = await online(BOB);
    const outsider = await online(OUTSIDER);
    expect(await bob.emitWithAck('board:join', { boardId: BOARD })).toEqual({ ok: true });
    expect(await outsider.emitWithAck('board:join', { boardId: BOARD })).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(await outsider.emitWithAck('board:join', null)).toEqual({ ok: false, code: 'NOT_FOUND' });
  });

  it('broadcasts a mutation to joined members', async () => {
    const bob = await online(BOB);
    await bob.emitWithAck('board:join', { boardId: BOARD });
    const event = once(bob, 'board:changed');
    prismaMock.list.findFirst.mockResolvedValue(null);
    prismaMock.list.create.mockResolvedValue({ id: 'L', boardId: BOARD, name: 'QA', position: 'a0', isDone: false });
    const res = await request(server).post(`/api/boards/${BOARD}/lists`).set('Authorization', `Bearer ${tokenOf(ALICE)}`).send({ name: 'QA' });
    expect(res.status).toBe(201);
    expect(await event).toEqual({ boardId: BOARD, entity: 'list', action: 'created', entityId: 'L', actorId: ALICE });
    expect(prismaMock.activityLog.create.mock.calls[0][0].data).toMatchObject({ action: 'list.created', meta: { listId: 'L', name: 'QA' } });
  });

  it('disconnects every socket of a user whose sessions are revoked', async () => {
    const bob = await online(BOB);
    const gone = once<string>(bob, 'disconnect');
    disconnectUser(BOB);
    expect(await gone).toBe('io server disconnect');
  });
});

describe('notifications', () => {
  const row = (userId: string, type: string) => ({
    id: 'n1', userId, type, createdAt: new Date(0), readAt: null, actor: user(ALICE),
    board: { id: BOARD, name: 'B' }, card: { id: CARD, title: 'C' }, data: {},
  });

  it('pushes CARD_ASSIGNED to the assignee but never to oneself', async () => {
    const bob = await online(BOB);
    const event = once<{ type: string }>(bob, 'notification:new');
    prismaMock.notification.createManyAndReturn.mockResolvedValue([{ id: 'n1' }]);
    prismaMock.notification.findMany.mockResolvedValue([row(BOB, 'CARD_ASSIGNED')]);
    const ctx = { userId: ALICE, boardId: BOARD };
    await notificationsService.cardAssigned(ctx, CARD, ALICE);
    expect(prismaMock.notification.createManyAndReturn).not.toHaveBeenCalled();
    await notificationsService.cardAssigned(ctx, CARD, BOB);
    expect((await event).type).toBe('CARD_ASSIGNED');
  });

  it('notifies creator and members about a comment, except the author', async () => {
    prismaMock.card.findUnique.mockResolvedValue({
      createdById: OUTSIDER, members: [{ userId: ALICE }, { userId: BOB }], list: { board: { workspaceId: WS } },
    });
    prismaMock.workspaceMember.findMany.mockResolvedValue([{ userId: BOB }]);
    prismaMock.notification.createManyAndReturn.mockResolvedValue([]);
    await notificationsService.commentAdded({ userId: ALICE, boardId: BOARD }, CARD, 'x'.repeat(200));
    expect(prismaMock.workspaceMember.findMany.mock.calls[0][0].where.userId.in).toEqual([OUTSIDER, BOB]);
    const { data } = prismaMock.notification.createManyAndReturn.mock.calls[0][0];
    expect(data).toHaveLength(1);
    expect(data[0].data.excerpt).toHaveLength(120);
  });

  it('DUE_SOON uses a key per card, member and due date', async () => {
    const now = new Date('2026-12-13T00:00:00.000Z');
    const dueDate = new Date('2026-12-13T10:00:00.000Z');
    prismaMock.card.findMany.mockResolvedValue([{ id: CARD, dueDate, members: [{ userId: BOB }], list: { boardId: BOARD } }]);
    prismaMock.notification.createManyAndReturn.mockResolvedValue([]);
    expect(await notificationsService.dueSoon(now)).toBe(0);
    expect(prismaMock.card.findMany.mock.calls[0][0].where.dueDate).toEqual({ gt: now, lte: new Date('2026-12-14T00:00:00.000Z') });
    const args = prismaMock.notification.createManyAndReturn.mock.calls[0][0];
    expect(args.skipDuplicates).toBe(true);
    expect(args.data[0].dedupeKey).toBe(`due:${CARD}:${BOB}:${dueDate.toISOString()}`);
  });

  it('404 when marking a notification of someone else', async () => {
    prismaMock.notification.updateMany.mockResolvedValue({ count: 0 });
    prismaMock.notification.findFirst.mockResolvedValue(null);
    const res = await request(server).patch(`/api/notifications/${CARD}/read`).set('Authorization', `Bearer ${tokenOf(BOB)}`);
    expect(res.status).toBe(404);
  });
});

describe('activity pages', () => {
  const get = (q: string) => request(server).get(`/api/boards/${BOARD}/activity${q}`).set('Authorization', `Bearer ${tokenOf(BOB)}`);
  const row = (id: string, ms: number) => ({ id, action: 'board.updated', createdAt: new Date(ms), actor: user(ALICE), boardId: BOARD, card: null, meta: {} });

  it('returns a cursor that continues after the last item', async () => {
    prismaMock.activityLog.findMany.mockResolvedValueOnce([row(CARD, 2000), row(WS, 1000)]).mockResolvedValueOnce([]);
    const first = await get('?limit=1');
    expect(first.body.data.items).toHaveLength(1);
    const second = await get(`?limit=1&cursor=${first.body.data.nextCursor}`);
    expect(second.body.data).toEqual({ items: [], nextCursor: null });
    expect(prismaMock.activityLog.findMany.mock.calls[1][0].where.OR).toEqual([
      { createdAt: { lt: new Date(2000) } },
      { createdAt: new Date(2000), id: { lt: CARD } },
    ]);
  });

  it('rejects a malformed cursor', async () => {
    expect((await get('?cursor=abc')).status).toBe(400);
  });
});
