import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import { generateNKeysBetween } from 'fractional-indexing';

const prisma = new PrismaClient();
const hash = (p: string) => argon2.hash(p, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });

async function upsertUser(email: string, fullName: string, password: string, systemRole: 'USER' | 'SUPER_ADMIN') {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return existing;
  return prisma.user.create({
    data: { email, fullName, passwordHash: await hash(password), systemRole, emailVerified: true },
  });
}

async function main() {
  await upsertUser('admin@taskboard.local', 'System Admin', 'Admin@12345', 'SUPER_ADMIN');
  const demo = await upsertUser('demo@taskboard.local', 'Demo User', 'Demo@12345', 'USER');

  const existingWs = await prisma.workspace.findFirst({ where: { ownerId: demo.id, name: 'Demo Workspace' } });
  if (existingWs) {
    console.log('seed: demo workspace already exists, skipping');
    return;
  }

  const [p1, p2, p3] = generateNKeysBetween(null, null, 3);
  const workspace = await prisma.workspace.create({
    data: {
      name: 'Demo Workspace',
      description: 'Sample workspace created by the seed script',
      ownerId: demo.id,
      members: { create: { userId: demo.id, role: 'OWNER' } },
    },
  });
  const board = await prisma.board.create({
    data: {
      workspaceId: workspace.id,
      name: 'Demo Board',
      description: 'Try dragging cards between lists',
      background: '#0079BF',
      createdById: demo.id,
      members: { create: { userId: demo.id, role: 'ADMIN' } },
      labels: {
        create: [
          { name: 'Bug', color: '#EB5A46' },
          { name: 'Feature', color: '#61BD4F' },
        ],
      },
      lists: {
        create: [
          { name: 'To Do', position: p1 },
          { name: 'In Progress', position: p2 },
          { name: 'Done', position: p3, isDone: true },
        ],
      },
    },
    include: { lists: { orderBy: { position: 'asc' } }, labels: true },
  });

  const [todo, doing, done] = board.lists;
  const bug = board.labels.find((l) => l.name === 'Bug')!;
  const feature = board.labels.find((l) => l.name === 'Feature')!;
  const [c1, c2] = generateNKeysBetween(null, null, 2);
  const tomorrow = new Date(Date.now() + 24 * 3600 * 1000);

  await prisma.card.create({
    data: {
      listId: todo.id,
      title: 'Set up project board',
      description: 'Create lists and invite teammates.',
      position: c1,
      priority: 'HIGH',
      dueDate: tomorrow,
      createdById: demo.id,
      labels: { create: { labelId: feature.id } },
      members: { create: { userId: demo.id } },
      checklists: {
        create: {
          title: 'Steps',
          position: c1,
          items: {
            create: [
              { content: 'Create lists', isCompleted: true, position: c1 },
              { content: 'Invite team', position: c2 },
            ],
          },
        },
      },
    },
  });
  await prisma.card.create({
    data: {
      listId: doing.id,
      title: 'Fix login redirect',
      position: c1,
      priority: 'URGENT',
      createdById: demo.id,
      labels: { create: { labelId: bug.id } },
    },
  });
  await prisma.card.create({
    data: { listId: done.id, title: 'Write README', position: c1, priority: 'LOW', createdById: demo.id },
  });
  console.log('seed: done');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
