import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import type { AnalyticsQuery } from './admin.schema.js';

// Columns are UTC `timestamp`s; convert explicitly so results do not depend on the session time zone.
const utc = (d: Date) => Prisma.sql`(${d.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
const within = (from: Date, to: Date) => Prisma.sql`x."createdAt" >= ${utc(from)} AND x."createdAt" < ${utc(to)}`;

/** Active user = performed at least one successful logged action (board activity or audited operation, sign-in included). */
const ACTORS = Prisma.sql`(
  SELECT "actorId", "createdAt" FROM "ActivityLog"
  UNION ALL
  SELECT "actorId", "createdAt" FROM "AuditLog" WHERE "actorId" IS NOT NULL AND "result" = 'SUCCESS'
)`;

async function periodCounts(from: Date, to: Date) {
  const createdAt = { gte: from, lt: to };
  const [users, workspaces, boards, cards, attachments, [active], [completed], [updated]] = await Promise.all([
    prisma.user.count({ where: { createdAt } }),
    prisma.workspace.count({ where: { createdAt } }),
    prisma.board.count({ where: { createdAt } }),
    prisma.card.count({ where: { createdAt } }),
    prisma.attachment.count({ where: { createdAt } }),
    prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(DISTINCT x."actorId")::int AS n FROM ${ACTORS} x WHERE ${within(from, to)}`,
    // Cards that entered a list currently marked as done.
    prisma.$queryRaw<{ n: number }[]>`
      SELECT COUNT(DISTINCT x."cardId")::int AS n FROM "ActivityLog" x
      JOIN "List" l ON l."id"::text = COALESCE(x."meta"->>'toListId', x."meta"->>'listId')
      WHERE x."action" IN ('card.moved', 'card.created') AND l."isDone" AND ${within(from, to)}`,
    prisma.$queryRaw<{ n: number }[]>`
      SELECT COUNT(DISTINCT x."cardId")::int AS n FROM "ActivityLog" x
      WHERE x."action" <> 'card.created' AND ${within(from, to)}`,
  ]);
  return { users, activeUsers: active.n, workspaces, boards, cards, cardsCompleted: completed.n, cardsUpdated: updated.n, attachments };
}

/** One row per bucket in the viewer's time zone, zeros included. */
function series({ from, to, bucket, tz }: AnalyticsQuery, source: Prisma.Sql, count = Prisma.sql`COUNT(*)`) {
  const start = (ts: Prisma.Sql) => Prisma.sql`date_trunc(${bucket}::text, (${ts} AT TIME ZONE 'UTC') AT TIME ZONE ${tz}::text)`;
  const last = new Date(to.getTime() - 1);
  return prisma.$queryRaw<{ date: string; n: number }[]>`
    SELECT to_char(b.start, 'YYYY-MM-DD') AS date, COALESCE(c.n, 0)::int AS n
    FROM generate_series(${start(utc(from))}, ${start(utc(last))}, ${`1 ${bucket}`}::text::interval) AS b(start)
    LEFT JOIN (
      SELECT t.start, ${count} AS n
      FROM (SELECT x.*, ${start(Prisma.sql`x."createdAt"`)} AS start FROM ${source} x WHERE ${within(from, to)}) t
      GROUP BY t.start
    ) c ON c.start = b.start
    ORDER BY b.start`;
}

export async function analytics(q: AnalyticsQuery) {
  const length = q.to.getTime() - q.from.getTime();
  const [users, workspaces, boards, cards, attachments, current, previous, newUsers, activeUsers, newWorkspaces, newBoards, newCards] =
    await Promise.all([
      prisma.user.count(),
      prisma.workspace.count(),
      prisma.board.count(),
      prisma.card.count(),
      prisma.attachment.count(),
      periodCounts(q.from, q.to),
      periodCounts(new Date(q.from.getTime() - length), q.from),
      series(q, Prisma.sql`"User"`),
      series(q, ACTORS, Prisma.sql`COUNT(DISTINCT t."actorId")`),
      series(q, Prisma.sql`"Workspace"`),
      series(q, Prisma.sql`"Board"`),
      series(q, Prisma.sql`"Card"`),
    ]);
  return {
    totals: { users, workspaces, boards, cards, attachments },
    current,
    previous,
    series: newUsers.map((r, i) => ({
      date: r.date,
      users: r.n,
      activeUsers: activeUsers[i].n,
      workspaces: newWorkspaces[i].n,
      boards: newBoards[i].n,
      cards: newCards[i].n,
    })),
  };
}
