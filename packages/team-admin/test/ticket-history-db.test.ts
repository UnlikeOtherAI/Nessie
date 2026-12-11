import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient, type Prisma } from '@prisma/client'
import type { TicketActivityPage } from '@nessie/schemas'

import { readTicketActivity, TicketHistoryError, type ProjectViewer } from '../src/ticket-history.js'

/**
 * A ticket's history against a real journal (docs/standards/history-reads.md).
 *
 * The world is the ontology evaluation's (docs/plans/2026-12-09-nessie-ontology
 * `evals/common.md`): team A with the public project Launch (Ada), a second
 * project Ops (Ada) and the protected project Protected (Pia only), its sibling
 * team B with Bravo (Dev), and Owen the organisation owner. Readers are built
 * from these rows, so the team boundary, a lost membership and a deleted name
 * change the next read exactly as they would in the app.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Person = 'ada' | 'dev' | 'gone' | 'owen' | 'pia'
type World = Awaited<ReturnType<typeof seedWorld>>

const BASE = Date.UTC(2026, 11, 1, 9)
const at = (minute: number) => new Date(BASE + minute * 60_000)

const seedWorld = async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID().slice(0, 8)
  const organization = await prisma.organization.create({ data: { name: `ticket-history-${suffix}` } })
  const organizationId = organization.id
  const people: Person[] = ['ada', 'dev', 'gone', 'owen', 'pia']
  const users = Object.fromEntries(await Promise.all(people.map(async (name) => [name, (await prisma.user.create({
    data: { displayName: name, email: `${name}-${suffix}@ticket-history.test` },
  })).id]))) as Record<Person, string>
  await prisma.organizationMember.createMany({ data: people.map((name) => ({
    organizationId, userId: users[name], role: name === 'owen' ? 'owner' as const : 'member' as const,
  })) })
  const project = async (name: string, visibility: 'protected' | 'public') => (await prisma.project.create({
    data: { name: `${name}-${suffix}`, organizationId, visibility },
  })).id
  const [launch, ops, guarded, bravo] = await Promise.all(
    [project('Launch', 'public'), project('Ops', 'public'), project('Protected', 'protected'), project('Bravo', 'public')])
  const teamA = await prisma.team.create({ data: { projectId: launch, name: `A-${suffix}` } })
  const teamB = await prisma.team.create({ data: { projectId: bravo, name: `B-${suffix}` } })
  await prisma.project.updateMany({ where: { id: { in: [launch, ops, guarded] } }, data: { teamId: teamA.id } })
  await prisma.project.update({ where: { id: bravo }, data: { teamId: teamB.id } })
  await prisma.projectMember.createMany({ data: [
    { projectId: launch, userId: users.ada }, { projectId: ops, userId: users.ada },
    { projectId: guarded, userId: users.pia }, { projectId: bravo, userId: users.dev },
  ] })
  const board = async (projectId: string, ...names: string[]) => {
    const { id } = await prisma.board.create({
      data: { projectId, organizationId, name: 'Board', isDefault: true, position: 0 },
    })
    const columns = Object.fromEntries(await Promise.all(names.map(async (name, position) => [name,
      (await prisma.boardColumn.create({ data: { boardId: id, organizationId, name, category: 'todo', position } })).id])))
    return { id, columns: columns as Record<string, string> }
  }
  const boards = {
    launch: await board(launch, 'To do', 'Doing'), ops: await board(ops, 'Ops column'),
    guarded: await board(guarded, 'Vault'), bravo: await board(bravo, 'Far'),
  }
  const label = async (boardId: string, projectId: string, name: string) => (await prisma.taskLabel.create({
    data: { boardId, projectId, organizationId, name, normalizedName: name.toLowerCase() },
  })).id
  const labels = { bug: await label(boards.launch.id, launch, 'Bug'), secret: await label(boards.guarded.id, guarded, 'Classified') }
  const ticket = async (projectId: string, title: string) => (await prisma.task.create({
    data: { organizationId, projectId, title },
  })).id
  const tickets = {
    launch: await ticket(launch, 'Public ticket'), guarded: await ticket(guarded, 'Hidden ticket'),
    bravo: await ticket(bravo, 'Sibling ticket'),
  }
  const ada = { isOrganizationAdmin: false, organizationId, teamId: teamA.id, userId: users.ada }
  const close = async () => {
    await prisma.organization.delete({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: Object.values(users) } } })
    await prisma.$disconnect()
  }
  return {
    prisma, organizationId, suffix, users, ada, boards, labels, tickets, close,
    teams: { a: teamA.id, b: teamB.id },
    projects: { launch, ops, guarded, bravo },
  }
}

/** A person reading with one team selected, from the current rows. */
const viewerFor = (world: World, person: Person, team: 'a' | 'b'): ProjectViewer => ({
  isOrganizationAdmin: person === 'owen',
  organizationId: world.organizationId,
  teamId: world.teams[team],
  userId: world.users[person],
})

/** A stored change at a fixed time, so order is decided by the fixture and not by the clock. */
const change = async (
  world: World, taskId: string, eventType: string, payload: Prisma.InputJsonObject, minute: number,
) => {
  const id = randomUUID()
  await world.prisma.taskEvent.create({ data: { id, taskId, eventType, payload, createdAt: at(minute) } })
  return id
}

const kindsOf = (page: TicketActivityPage) => page.entries.map((entry) => entry.kind)
/** How a page ended and what it holds, the two things every assertion below is about. */
const shape = (page: TicketActivityPage) => [page.end, kindsOf(page)]

/** Every page of a history, oldest last, or the refusal it answered with. */
const walk = async (world: World, viewer: ProjectViewer, taskId: string, limit = 3) => {
  const pages: TicketActivityPage[] = []
  let before: string | undefined
  try {
    for (;;) {
      const page = await readTicketActivity(world.prisma, viewer, taskId, { limit, ...(before ? { before } : {}) })
      pages.push(page)
      if (!page.next) return pages
      assert.ok(pages.length < 50, 'a walk ends')
      before = page.next
    }
  } catch (error) {
    if (error instanceof TicketHistoryError) return error.code
    throw error
  }
}

const refuses = (code: string) => (error: unknown) => error instanceof TicketHistoryError && error.code === code

/** The client with its journal read counted. */
const countingJournal = (world: World) => {
  let reads = 0
  const client = new Proxy(world.prisma, {
    get: (target, property, receiver) => property === 'taskEvent'
      ? new Proxy(target.taskEvent, {
        get: (delegate, method) => method === 'findMany'
          ? (...args: Parameters<typeof delegate.findMany>) => { reads += 1; return delegate.findMany(...args) }
          : Reflect.get(delegate, method),
      })
      : Reflect.get(target, property, receiver),
  })
  return { client: client as unknown as PrismaClient, reads: () => reads }
}

runDatabaseTest('a ticket’s history lists its changes newest first, each with who made it', async (t) => {
  const world = await seedWorld()
  t.after(world.close)
  const { tickets: { launch }, boards, labels, users } = world
  const session = { kind: 'session' } as const
  await change(world, launch, 'created', { by: users.ada, origin: session, boardId: boards.launch.id, columnId: boards.launch.columns['To do'] }, 0)
  await change(world, launch, 'labels_changed', { by: users.ada, origin: session, added: [labels.bug], removed: [] }, 1)
  await change(world, launch, 'column_entered', { by: users.ada, origin: session,
    fromColumnId: boards.launch.columns['To do'], toColumnId: boards.launch.columns.Doing }, 2)
  await change(world, launch, 'status_changed', { by: `source:${randomUUID()}`, origin: { kind: 'source', boardSourceId: randomUUID() },
    from: 'inbox', to: 'in_progress' }, 3)
  await change(world, launch, 'detail_edited', { detailSha256: 'a', previousDetailSha256: 'b' }, 4)

  const page = await readTicketActivity(world.prisma, world.ada, launch, { limit: 20 })
  assert.deepEqual([page.end, page.more, page.next], ['history', false, null])
  assert.deepEqual(kindsOf(page), ['description_edited', 'status_changed', 'moved', 'labels_changed', 'created'])
  const [edited, status, moved, labelled, created] = page.entries
  assert.deepEqual(edited.actor, { kind: 'system' }, 'a change nobody authored is the platform’s')
  assert.deepEqual(status.actor, { kind: 'source' }, 'a board sync is never shown as a person')
  assert.deepEqual([status.from, status.to],
    [{ kind: 'status', value: 'inbox' }, { kind: 'status', value: 'in_progress' }])
  assert.deepEqual([moved.from, moved.to], [
    { kind: 'column', id: boards.launch.columns['To do'], name: 'To do' },
    { kind: 'column', id: boards.launch.columns.Doing, name: 'Doing' },
  ])
  assert.deepEqual(labelled.added, [{ kind: 'label', id: labels.bug, name: 'Bug' }])
  assert.deepEqual(labelled.actor, { kind: 'user', userId: users.ada })
  assert.deepEqual([created.actor, created.from, created.to], [{ kind: 'user', userId: users.ada }, null, null])
  // The row's own fields never reach a reader: the description's hash is not history.
  assert.ok(!JSON.stringify(page).includes('detailSha256'))
  assert.deepEqual(page.retention, { kind: 'with_thing' }, 'the journal is never pruned')
})

runDatabaseTest('the ticket is admitted first: a missing, hidden or another team’s ticket answers as missing and no row is read', async (t) => {
  const world = await seedWorld()
  t.after(world.close)
  const { tickets, boards, users } = world
  const session = { kind: 'session' } as const
  await change(world, tickets.launch, 'created', { by: users.ada, origin: session }, 0)
  await change(world, tickets.guarded, 'created', { by: users.pia, origin: session }, 0)
  await change(world, tickets.bravo, 'created', { by: users.dev, origin: session }, 0)
  await change(world, tickets.bravo, 'column_entered', { fromColumnId: null, toColumnId: boards.bravo.columns.Far }, 1)
  const { client, reads } = countingJournal(world)

  const refusals: Array<[string, string]> = [
    ['a missing id', randomUUID()],
    ['an id that is not an id', 'not-a-ticket'],
    ['a hidden project’s ticket', tickets.guarded],
    ['the sibling team’s ticket', tickets.bravo],
  ]
  for (const [named, taskId] of refusals) {
    await assert.rejects(readTicketActivity(client, world.ada, taskId, { limit: 20 }), refuses('NOT_FOUND'), named)
  }
  assert.equal(reads(), 0, 'not one journal row was read for a ticket that answers as missing')
  await readTicketActivity(client, world.ada, tickets.launch, { limit: 20 })
  assert.equal(reads(), 1)
})

runDatabaseTest('the team boundary holds in both directions, for the organisation owner with either team selected', async (t) => {
  const world = await seedWorld()
  t.after(world.close)
  const { tickets, users } = world
  const session = { kind: 'session' } as const
  await change(world, tickets.launch, 'created', { by: users.ada, origin: session }, 0)
  await change(world, tickets.bravo, 'created', { by: users.dev, origin: session }, 0)
  await change(world, tickets.guarded, 'created', { by: users.pia, origin: session }, 0)

  // Nothing from team B in team A's answers, and the reverse.
  assert.equal(await walk(world, viewerFor(world, 'ada', 'a'), tickets.bravo), 'NOT_FOUND')
  assert.equal(await walk(world, viewerFor(world, 'dev', 'b'), tickets.launch), 'NOT_FOUND')
  const inA = await readTicketActivity(world.prisma, viewerFor(world, 'owen', 'a'), tickets.launch, { limit: 20 })
  const inB = await readTicketActivity(world.prisma, viewerFor(world, 'owen', 'b'), tickets.bravo, { limit: 20 })
  assert.deepEqual(inA.entries.map((entry) => entry.actor), [{ kind: 'user', userId: users.ada }])
  assert.deepEqual(inB.entries.map((entry) => entry.actor), [{ kind: 'user', userId: users.dev }])
  assert.equal(await walk(world, viewerFor(world, 'owen', 'a'), tickets.bravo), 'NOT_FOUND', 'Owen, team A selected')
  assert.equal(await walk(world, viewerFor(world, 'owen', 'b'), tickets.launch), 'NOT_FOUND', 'Owen, team B selected')
  // An organisation owner does reach a protected project of the selected team.
  assert.deepEqual(kindsOf(await readTicketActivity(world.prisma, viewerFor(world, 'owen', 'a'), tickets.guarded, { limit: 20 })), ['created'])
  // A membership lost is the next read refusing.
  await world.prisma.projectMember.deleteMany({ where: { projectId: world.projects.launch, userId: users.ada } })
  assert.equal(await walk(world, world.ada, tickets.launch), 'NOT_FOUND')
})

runDatabaseTest('a change that names something the reader may not see ends the history there: not listed, not counted, nothing older', async (t) => {
  const world = await seedWorld()
  t.after(world.close)
  const { tickets: { launch }, boards, users } = world
  const ada = { by: users.ada, origin: { kind: 'session' as const } }
  // Three changes Ada can be told about in full, one that names a column of the
  // protected project, then three more she could have read and one she cannot.
  for (const minute of [0, 1, 2]) await change(world, launch, 'detail_edited', ada, minute)
  const hiddenMove = await change(world, launch, 'column_entered', { ...ada,
    fromColumnId: boards.guarded.columns.Vault, toColumnId: boards.launch.columns.Doing }, 3)
  for (const minute of [4, 5, 6]) await change(world, launch, 'priority_changed', { ...ada, from: 'low', to: 'high' }, minute)
  await change(world, launch, 'created', ada, -1)

  // Newest first: the three stated changes, then the one that cannot be stated.
  const page = await readTicketActivity(world.prisma, world.ada, launch, { limit: 3 })
  assert.deepEqual(shape(page), ['unavailable', ['priority_changed', 'priority_changed', 'priority_changed']])
  assert.deepEqual([page.more, page.next], [false, null])
  // A limit past the stop is not filled from before it.
  const all = await readTicketActivity(world.prisma, world.ada, launch, { limit: 20 })
  assert.equal(all.entries.length, 3, 'a larger limit is not filled from before the stop')
  assert.deepEqual(all.end, 'unavailable')
  // Walking back from just after the hidden change reaches it and stops the same way.
  const stopped = await readTicketActivity(world.prisma, world.ada, launch, { limit: 3, before: `${at(3).toISOString()}_ffffffff-ffff-ffff-ffff-ffffffffffff` })
  assert.deepEqual(shape(stopped), ['unavailable', []])
  const output = JSON.stringify([page, all, stopped])
  assert.ok(!output.includes('Vault') && !output.includes(hiddenMove), 'the withheld change is not in the answer')

  // The same change naming a column of a project Ada reads withholds nothing.
  await world.prisma.taskEvent.update({ where: { id: hiddenMove },
    data: { payload: { ...ada, fromColumnId: boards.ops.columns['Ops column'], toColumnId: boards.launch.columns.Doing } } })
  const whole = await walk(world, world.ada, launch, 4)
  assert.ok(Array.isArray(whole))
  assert.deepEqual(whole.map((entry) => entry.end), ['page', 'history'])
  assert.deepEqual(whole.flatMap(kindsOf), [
    'priority_changed', 'priority_changed', 'priority_changed', 'moved',
    'description_edited', 'description_edited', 'description_edited', 'created',
  ])
  assert.deepEqual(whole.flatMap((entry) => entry.entries)[3].from,
    { kind: 'column', id: world.boards.ops.columns['Ops column'], name: 'Ops column' })
})

runDatabaseTest('a name that no longer exists ends the history the same way, whichever kind of name it was', async (t) => {
  const world = await seedWorld()
  t.after(world.close)
  const { tickets: { launch }, boards, labels, users } = world
  const session = { kind: 'session' } as const
  const agent = async (visibility: 'private' | 'team', ownerUserId: string | null = null) => (await world.prisma.agent.create({
    data: { name: `helper-${randomUUID()}`, organizationId: world.organizationId, projectId: world.projects.launch,
      teamId: world.teams.a, visibility, ...(ownerUserId ? { ownerUserId } : {}) },
  })).id
  const teamAgent = await agent('team')
  const epicId = (await world.prisma.task.create({ data: { organizationId: world.organizationId,
    projectId: world.projects.launch, title: 'Epic' } })).id
  const typeId = (await world.prisma.taskType.create({ data: { organizationId: world.organizationId,
    projectId: world.projects.launch, boardId: boards.launch.id, name: 'Bug', normalizedName: 'bug', icon: 'bug', position: 0 } })).id
  await change(world, launch, 'created', { by: users.ada, origin: session }, 0)
  await change(world, launch, 'labels_changed', { by: users.ada, origin: session, added: [labels.bug], removed: [] }, 1)
  await change(world, launch, 'column_entered', { by: users.ada, origin: session, fromColumnId: null, toColumnId: boards.launch.columns.Doing }, 2)
  await change(world, launch, 'type_changed', { by: users.ada, origin: session, from: null, to: typeId }, 3)
  await change(world, launch, 'parent_changed', { by: users.ada, origin: session, from: null, to: epicId }, 4)
  await change(world, launch, 'assigned', { by: users.ada, origin: session, assigneeUserId: users.gone, assigneeAgentId: null }, 5)
  await change(world, launch, 'assigned', { by: users.ada, origin: session, assigneeUserId: null, assigneeAgentId: teamAgent }, 6)
  const page = async () => readTicketActivity(world.prisma, world.ada, launch, { limit: 20 })
  assert.equal((await page()).entries.length, 7)

  // Oldest name first: each deletion cuts the history at the change that names it,
  // and every newer change is still read in full.
  const removed: Array<[string, () => Promise<unknown>, string[]]> = [
    ['a label', () => world.prisma.taskLabel.delete({ where: { id: labels.bug } }),
      ['assigned', 'assigned', 'epic_changed', 'type_changed', 'moved']],
    ['a column', () => world.prisma.boardColumn.delete({ where: { id: boards.launch.columns.Doing } }),
      ['assigned', 'assigned', 'epic_changed', 'type_changed']],
    ['a type', () => world.prisma.taskType.delete({ where: { id: typeId } }), ['assigned', 'assigned', 'epic_changed']],
    ['an epic', () => world.prisma.task.delete({ where: { id: epicId } }), ['assigned', 'assigned']],
    ['a person', () => world.prisma.user.delete({ where: { id: users.gone } }), ['assigned']],
    ['an agent', () => world.prisma.agent.update({ where: { id: teamAgent }, data: { deletedAt: new Date() } }), []],
  ]
  for (const [what, remove, listed] of removed) {
    await remove()
    assert.deepEqual(shape(await page()), ['unavailable', listed], `after ${what} is gone`)
  }
})

runDatabaseTest('a hidden change is never counted: it takes no slot, and `more` needs a change that can be stated', async (t) => {
  const world = await seedWorld()
  t.after(world.close)
  const { tickets: { launch }, users } = world
  const ada = { by: users.ada, origin: { kind: 'session' as const } }
  // The creation, three changes Ada may not be told about (they name the
  // protected project's label), then three she can.
  await change(world, launch, 'created', ada, 0)
  for (const minute of [1, 2, 3]) await change(world, launch, 'labels_changed', { ...ada, added: [world.labels.secret], removed: [] }, minute)
  const stated: string[] = []
  for (const minute of [4, 5, 6]) stated.unshift(await change(world, launch, 'detail_edited', ada, minute))

  // Two slots, both filled with stated changes although the next row is stated too.
  const page = await readTicketActivity(world.prisma, world.ada, launch, { limit: 2 })
  assert.deepEqual([page.end, page.more], ['page', true])
  assert.deepEqual(page.entries.map((entry) => entry.id), stated.slice(0, 2))
  assert.equal(page.next, `${page.entries[1]!.at}_${page.entries[1]!.id}`)
  // The last stated change ends the page: there is no further page to offer.
  const edge = await readTicketActivity(world.prisma, world.ada, launch, { limit: 3 })
  assert.deepEqual([edge.end, edge.more, edge.next], ['unavailable', false, null])
  assert.deepEqual(edge.entries.map((entry) => entry.id), stated)
  // Continuing after the last stated change promises nothing.
  const after = await readTicketActivity(world.prisma, world.ada, launch, { limit: 2, before: page.next })
  assert.deepEqual([after.end, after.more], ['unavailable', false])
  assert.deepEqual(kindsOf(after), ['description_edited'])

  // Without the withheld changes the same walk reaches the creation.
  await world.prisma.taskEvent.deleteMany({ where: { taskId: launch, eventType: 'labels_changed' } })
  const whole = await walk(world, world.ada, launch, 2)
  assert.ok(Array.isArray(whole))
  assert.deepEqual([whole.map((read) => read.end), whole.flatMap(kindsOf)],
    [['page', 'history'], ['description_edited', 'description_edited', 'description_edited', 'created']])
})

runDatabaseTest('a cursor this read did not return is refused, and a walk over every page repeats and loses nothing', async (t) => {
  const world = await seedWorld()
  t.after(world.close)
  const { tickets: { launch }, users } = world
  const ada = { by: users.ada, origin: { kind: 'session' as const } }
  // Two changes in one stored instant, so order among equals is by id and must be kept across pages.
  const stored: Array<{ at: Date; id: string }> = []
  for (const minute of [0, 0, 1, 1, 2, 2, 3, 3, 4]) stored.push({ at: at(minute), id: await change(world, launch, 'detail_edited', ada, minute) })
  const newestFirst = stored.slice(0).sort(
    (left, right) => right.at.getTime() - left.at.getTime() || (left.id < right.id ? 1 : -1),
  )
  const pages = await walk(world, world.ada, launch, 2)
  assert.ok(Array.isArray(pages))
  assert.deepEqual(pages.map((entry) => entry.end), ['page', 'page', 'page', 'page', 'history'])
  assert.deepEqual(
    pages.flatMap((entry) => entry.entries.map((entryItem) => entryItem.id)),
    newestFirst.map((entryItem) => entryItem.id),
    'every change once, newest first, in one order',
  )
  const capped = await readTicketActivity(world.prisma, world.ada, launch, { limit: Number.MAX_SAFE_INTEGER })
  assert.equal(capped.entries.length, 9, 'a limit beyond the maximum is capped, not refused')

  for (const before of ['garbage', `${at(1).toISOString()}_not-an-id`, `${at(1).toISOString()}_${randomUUID()}`.replace('T', ' '), '']) {
    await assert.rejects(readTicketActivity(world.prisma, world.ada, launch, { before }),
      refuses('CURSOR_INVALID'), JSON.stringify(before))
  }
})

runDatabaseTest('an author that can no longer be expressed is unavailable, and a private agent is attributed to its owner', async (t) => {
  const world = await seedWorld()
  t.after(world.close)
  const { tickets: { launch }, users } = world
  const runId = randomUUID()
  const agent = async (data: Partial<Prisma.AgentCreateInput>) => (await world.prisma.agent.create({ data: {
    name: `agent-${randomUUID()}`, organizationId: world.organizationId, ...data,
  } })).id
  const team = await agent({ projectId: world.projects.launch, teamId: world.teams.a, visibility: 'team' })
  const own = await agent({ projectId: world.projects.launch, teamId: world.teams.a, visibility: 'private', ownerUserId: users.ada })
  const someoneElses = await agent({ projectId: world.projects.launch, teamId: world.teams.a, visibility: 'private', ownerUserId: users.pia })
  const movedOut = await agent({ projectId: world.projects.bravo, teamId: world.teams.b, visibility: 'team' })
  const byAgent = (agentId: string, minute: number) => change(world, launch, 'detail_edited',
    { by: `agent:${agentId}`, origin: { kind: 'agent', agentId, runId } }, minute)
  await byAgent(team, 0)
  await byAgent(own, 1)
  await byAgent(someoneElses, 2)
  await byAgent(movedOut, 3)
  await change(world, launch, 'detail_edited', { by: users.gone, origin: { kind: 'session' } }, 4)
  await world.prisma.user.delete({ where: { id: users.gone } })

  const page = await readTicketActivity(world.prisma, world.ada, launch, { limit: 20 }, {
    personNames: async (ids) => new Map(ids.map((id) => [id, id === users.ada ? 'Ada' : 'Pia'])),
  })
  assert.equal(page.end, 'history', 'an author never ends a history; only a name a change is about does')
  assert.deepEqual(page.entries.map((entry) => entry.actor), [
    { kind: 'unavailable' },
    { kind: 'unavailable' },
    { kind: 'delegated', owner: { userId: users.pia, name: 'Pia' } },
    { kind: 'agent', agentId: own },
    { kind: 'agent', agentId: team },
  ])
})

runDatabaseTest('a run is told every project a returned change names, and only those', async (t) => {
  const world = await seedWorld()
  t.after(world.close)
  const { tickets: { launch }, boards, users } = world
  // A ticket that arrived in Launch from Ops: the move names a column of each.
  await change(world, launch, 'created', { by: users.ada, origin: { kind: 'session' } }, 0)
  await change(world, launch, 'column_entered', { by: users.ada, origin: { kind: 'session' },
    fromColumnId: boards.ops.columns['Ops column'], toColumnId: boards.launch.columns.Doing }, 1)
  await change(world, launch, 'detail_edited', { by: users.ada, origin: { kind: 'session' } }, 2)
  const projects: string[] = []
  const page = await readTicketActivity(world.prisma, world.ada, launch, { limit: 20 },
    { onProjectRead: (projectId) => projects.push(projectId) })
  assert.equal(page.end, 'history')
  assert.deepEqual([...new Set(projects)].sort(), [world.projects.launch, world.projects.ops].sort())

  // A hidden project is never named to the run: its change stopped the page instead.
  await change(world, launch, 'column_entered', { by: users.ada, origin: { kind: 'session' },
    fromColumnId: null, toColumnId: boards.guarded.columns.Vault }, 3)
  const stopped: string[] = []
  const cut = await readTicketActivity(world.prisma, world.ada, launch, { limit: 2 },
    { onProjectRead: (projectId) => stopped.push(projectId) })
  assert.deepEqual(shape(cut), ['unavailable', []], 'the newest change names a hidden column, so nothing is listed')
  assert.deepEqual(stopped, [world.projects.launch])
})
