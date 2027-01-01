import { randomUUID } from 'node:crypto'
import { PrismaClient, type Prisma } from '@prisma/client'
import Fastify from 'fastify'
import { createLocalHumanAuthorityFixture } from './local-human-authority.js'
import { registerAgentIndexRoutes } from '../../src/routes/agent-index.js'
import { registerProjectAutonomousDriveRoutes } from '../../src/routes/project-autonomous-drive.js'
import { registerTicketWorkRoutes } from '../../src/routes/ticket-work.js'

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const [editor, member, outsider] = await Promise.all(['Ondrej', 'Jana', 'Visitor'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `work-view-${name}-${suffix}@example.test` } })))
  const organization = await prisma.organization.create({ data: { name: `work-view-${suffix}` } })
  await prisma.organizationMember.createMany({
    data: [editor!, member!, outsider!].map((user) => ({ organizationId: organization.id, userId: user.id, role: 'member' })),
  })
  const project = await prisma.project.create({ data: { name: `Nessie ${suffix}`, organizationId: organization.id } })
  await prisma.projectMember.createMany({
    data: [editor!, member!].map((user) => ({ projectId: project.id, userId: user.id })),
  })
  const team = await prisma.team.create({ data: { name: `Engineering ${suffix}`, projectId: project.id } })
  await prisma.teamMember.createMany({ data: [editor!, member!, outsider!].map(user =>
    ({ teamId: team.id, userId: user.id })) })
  const channel = (label: string, visibility: 'public' | 'protected') => prisma.channel.create({
    data: {
      label, slug: `${label}-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id, visibility,
    },
  })
  const room = await channel('engineering', 'public')
  // A room that went protected after its trigger was made: its reader list is
  // no longer the project's, so a ticket reader outside it gets no link.
  const closedRoom = await channel('leads', 'protected')
  await prisma.channelMember.create({ data: { channelId: closedRoom.id, userId: editor!.id } })
  const board = await prisma.board.create({
    data: { isDefault: true, name: 'Engineering', organizationId: organization.id, position: 0, projectId: project.id },
  })
  const [todo, doing, done] = await Promise.all([
    ['To do', 'todo', 0], ['In progress', 'in_progress', 1], ['Done', 'done', 2],
  ].map(([name, category, position]) => prisma.boardColumn.create({
    data: {
      boardId: board.id, category: category as 'todo', name: name as string,
      organizationId: organization.id, position: position as number,
    },
  })))
  const [cto, reviewer] = await Promise.all(['CTO', 'Reviewer'].map((name) =>
    prisma.agent.create({ data: { name, organizationId: organization.id, teamId: team.id } })))
  const ticketConfig = (columnIds: string[], wakesPerTicket = 30) => ({
    boardId: board.id,
    pickup: { assignOnPickup: true, columnIds },
    limits: { startsPerDay: 20, wakesPerTicket },
    instructions: { general: 'Triage it.' },
  })
  const trigger = await prisma.agentTrigger.create({
    data: {
      agentId: cto!.id, type: 'ticket_changed', targetChannelId: room.id, name: 'Pick up',
      config: ticketConfig([doing!.id], 12), scopeBoardId: board.id, scopeProjectId: project.id,
    },
  })
  // The board keeps the disabled trigger visible on its own column.
  const paused = await prisma.agentTrigger.create({
    data: {
      agentId: reviewer!.id, type: 'ticket_changed', targetChannelId: room.id, enabled: false, status: 'paused',
      config: ticketConfig([done!.id]), scopeBoardId: board.id, scopeProjectId: project.id,
    },
  })
  const task = (title: string) =>
    prisma.task.create({ data: { organizationId: organization.id, projectId: project.id, title } })
  const [working, finished, stopped, closed] = await Promise.all([
    task('Fix login redirect'), task('Ship the docs'), task('Refactor billing'), task('Leads only'),
  ])
  const thread = (channelId: string, taskId: string) => prisma.thread.create({
    data: { agentId: cto!.id, channelId, metadata: { taskId, triggerId: trigger.id }, title: 'work' },
  })
  type Work = Prisma.AgentTicketWorkUncheckedCreateInput
  const work = async (taskId: string, channelId: string, data: Pick<Work, 'status'> & Partial<Work>) =>
    prisma.agentTicketWork.create({ data: {
      agentId: cto!.id, organizationId: organization.id, projectId: project.id, taskId, triggerId: trigger.id,
      threadId: (await thread(channelId, taskId)).id, startedByUserId: editor!.id, ...data,
    } })
  const workingRecord = await work(working.id, room.id, {
    status: 'active', wakeCount: 3, lastWakeAt: new Date(), lastWakeReason: 'ticket_commented',
  })
  await work(finished.id, room.id, { status: 'done', endedAt: new Date(), endedReason: 'left_flow', stateReason: 'left_flow' })
  await work(stopped.id, room.id, {
    status: 'failed', endedAt: new Date(), endedReason: 'limit_wakes', stateReason: 'limit_wakes', wakeCount: 12,
  })
  const closedRecord = await work(closed.id, closedRoom.id, { status: 'parked' })
  const ordinaryThread = await prisma.thread.create({ data: { agentId: cto!.id, channelId: room.id } })
  return {
    teamId: team.id,
    board, closed, closedRecord, cto: cto!, doing: doing!, editor: editor!, finished, member: member!,
    ordinaryThread, organization, outsider: outsider!, paused, project, room, stopped, todo: todo!, trigger,
    working, workingRecord, done: done!, reviewer: reviewer!,
    cleanup: async () => {
      await prisma.organization.deleteMany({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [editor!.id, member!.id, outsider!.id] } } })
    },
  }
}

type Seeded = Awaited<ReturnType<typeof seed>>

export const withRoutes = async (
  run: (input: {
    app: ReturnType<typeof Fastify>
    as: (userId: string, roles?: string[], teamId?: string) => void
    s: Seeded
    prisma: PrismaClient
  }) => Promise<void>,
  beforeStartTransaction?: (prisma: PrismaClient) => Promise<void>,
) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  let viewer = { id: s.editor.id, roles: ['member'], teamId: s.teamId }
  const accessible = () => (viewer.id === s.outsider.id ? [] : [s.project.id])
  const app = Fastify({ logger: false })
  app.addHook('onRequest', async (request) => {
    if (!request.headers['x-test-untrusted']) request.authenticatedWith = 'session'
  })
  const routePrisma = beforeStartTransaction ? new Proxy(prisma, {
    get(target, property, receiver) {
      if (property !== '$transaction') return Reflect.get(target, property, receiver)
      return async (...args: unknown[]) => {
        await beforeStartTransaction(prisma)
        return Reflect.apply(prisma.$transaction, prisma, args)
      }
    },
  }) : prisma
  const authority = createLocalHumanAuthorityFixture(prisma)
  const deps = {
    ...authority, authSecret: randomUUID(),
    isProjectAccessibleToActor: async (_actor: unknown, projectId: string) => accessible().includes(projectId),
    listAccessibleProjectIds: async () => accessible(),
    taskVisibilityFor: async () => ({
      accessibleProjectIds: accessible(), actorUserId: viewer.id, teamId: viewer.teamId,
    }),
    prisma: routePrisma,
    requireActorContext: () => ({
      actor: { actorType: 'user', actorId: viewer.id, roles: viewer.roles },
      actionContext: { requestId: randomUUID() },
      tenant: { organizationId: s.organization.id, teamId: viewer.teamId },
    }),
    requireUserActor: () => true,
  } as never
  registerAgentIndexRoutes(app, deps)
  registerTicketWorkRoutes(app, deps)
  registerProjectAutonomousDriveRoutes(app, deps)
  await app.ready()
  try {
    await run({ app, as: (id, roles = ['member'], teamId = s.teamId) => { viewer = { id, roles, teamId } }, s, prisma })
  } finally {
    await app.close()
    try { await s.cleanup() } finally { await prisma.$disconnect() }
  }
}

export const read = async <T>(app: ReturnType<typeof Fastify>, url: string): Promise<{ status: number; data: T }> => {
  const response = await app.inject({ method: 'GET', url })
  return { status: response.statusCode, data: (response.json() as { data: T }).data }
}
