import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { parseProjectId, parseUserId,
  type AuthorizedActionContext, type BoardSourceRecord } from '@nessie/schemas'
import { HistoricalPeopleReadError, mapProjectTask, projectTaskInclude, projectTicketActors, UoaRosterRejectedError,
  type HistoricalPeopleDeps, type ProjectTaskRecord } from '@nessie/team-admin'
import { organizationPersonNames } from '../src/services/organization-person-names.js'
import { boardSourceRecordsForViewer } from '../src/services/linear-source-records.js'

const organizationId = randomUUID()
const viewerId = randomUUID()
const ownerId = randomUUID()
const sourceId = randomUUID()
const projectId = randomUUID()
const identity = { organizationId: 'original-org', subject: 'viewer', teamId: 'team', tokenVersion: 1 }
const input = { organizationId, viewerUserId: viewerId, uoaIdentity: identity }
const fake = (local = false): PrismaClient => ({
  organization: { findUnique: async () => ({ externalOrgId: local ? null : identity.organizationId }) },
  user: { findMany: async ({ where, select }: {
    where: { id: { in: string[] } }; select: Record<string, boolean>
  }) => {
    if (!local) assert.deepEqual(Object.keys(select).sort(), ['id', 'uoaSub'])
    assert.equal(Object.hasOwn(where, 'organizationMembers'), false)
    return where.id.in.map(id => ({ id, uoaSub: local ? null : id === viewerId ? identity.subject : 'original-owner',
      displayName: 'Local person', avatarUrl: null, avatarAttachmentId: null }))
  } },
  agent: { findMany: async () => [] },
  boardSource: { findMany: async () => [{ id: sourceId, projectId, connection: { ownerUserId: ownerId } }] },
  productAccountLink: { findUnique: async () => { assert.fail('latest account link cannot supply original proof') } },
}) as unknown as PrismaClient
const canonical = (name: string | null): HistoricalPeopleDeps => ({ readDisplay: async value => {
  assert.deepEqual(value.identity, identity)
  assert.equal(value.externalOrgId, identity.organizationId)
  return { id: value.subject, name, deleted: false }
} })
const ticket = (): ProjectTaskRecord => ({ id: randomUUID(), organizationId, assigneeUserId: ownerId,
  assigneeName: 'Copied person', ownerUserId: ownerId, ownerName: 'Copied owner', agentId: null,
  assigneeAgentId: null, runId: null, title: 'Original task' }) as ProjectTaskRecord
const actor: AuthorizedActionContext = { actor: { actorId: viewerId, actorType: 'user', roles: ['member'] },
  tenant: { organizationId, projectId, teamId: randomUUID() }, actionContext: { requestId: 'source-people', uoaIdentity: identity } }
const source = (): BoardSourceRecord => ({ id: sourceId, projectId: parseProjectId(projectId),
  connectionOwnerUserId: parseUserId(ownerId), connectionOwnerDisplayName: 'Copied source owner',
  name: 'Original source', managedBoards: false }) as BoardSourceRecord

test('ticket people use original historical display, including nullable and former members without local membership joins', async () => {
  const names = await organizationPersonNames(fake(), input, canonical('Former member'))([ownerId, ownerId])
  assert.deepEqual([...names], [[ownerId, 'Former member']])
  assert.equal((await organizationPersonNames(fake(), input, canonical(null))([ownerId])).get(ownerId), null)
  const missing = await organizationPersonNames(fake(), input,
    { readDisplay: async () => { throw new UoaRosterRejectedError('missing target', 404) } })([ownerId])
  assert.equal(missing.get(ownerId), null)
})

test('ordinary admitted task names are canonical; the default worker presenter stays unchanged', async () => {
  const original = ticket()
  const viewer = { organizationId, teamId: actor.tenant.teamId!, viewerUserId: viewerId,
    personNames: organizationPersonNames(fake(), input, canonical(null)) }
  const [projected] = await projectTicketActors(fake(), [original], { ...viewer, projectHumanNames: true })
  assert.equal(projected?.assigneeName, null)
  assert.equal(projected?.ownerName, null)
  assert.equal(projected?.assigneeUserId, ownerId)
  assert.equal(projected?.title, original.title)
  assert.equal(original.assigneeName, 'Copied person')
  const unchanged = await projectTicketActors(fake(), [original], { ...viewer,
    personNames: async () => { assert.fail('ordinary worker mode is outside this interactive cutover') } })
  assert.deepEqual(unchanged, [original])
  await assert.rejects(projectTicketActors(fake(), [{ ...original, organizationId: randomUUID() }],
    { ...viewer, projectHumanNames: true, personNames: async () => { assert.fail('foreign task') } }),
  (error: unknown) => error instanceof HistoricalPeopleReadError && error.statusCode === 403)
})

test('committed task/source people remain neutral without external I/O while no-IdP names remain local', async () => {
  const deps: HistoricalPeopleDeps = { readDisplay: async () => { assert.fail('committed presentation cannot call UOA') } }
  const names = organizationPersonNames(fake(), { ...input, presentation: 'committed' }, deps)
  assert.equal((await names([ownerId])).get(ownerId), null)
  const [ack] = await boardSourceRecordsForViewer(fake(), actor, [source()], undefined,
    { presentation: 'committed', deps })
  assert.equal(ack?.connectionOwnerDisplayName, null)
  assert.equal(ack?.connectionOwnerUserId, ownerId)
  const local = organizationPersonNames(fake(true), { ...input, presentation: 'committed' }, deps)
  assert.equal((await local([ownerId])).get(ownerId), 'Local person')
})

test('ordinary source attribution checks original source provenance before canonical owner display', async () => {
  const [view] = await boardSourceRecordsForViewer(fake(), actor, [source()], undefined,
    { deps: canonical('Přejmenovaný člověk') })
  assert.equal(view?.connectionOwnerDisplayName, 'Přejmenovaný člověk')
  assert.equal(view?.connectionOwnerUserId, ownerId)
  assert.equal(view?.name, 'Original source')
  await assert.rejects(boardSourceRecordsForViewer(fake(), actor,
    [{ ...source(), projectId: parseProjectId(randomUUID()) }],
    undefined, { deps: { readDisplay: async () => { assert.fail('foreign source') } } }),
  (error: unknown) => error instanceof HistoricalPeopleReadError && error.statusCode === 503)
})

test('optional committed display failure preserves product facts without logging provider details', async () => {
  const unavailable = { organization: { findUnique: async () => { throw new Error('sensitive connection detail') } },
    boardSource: { findMany: async () => { throw new Error('sensitive source detail') } },
  } as unknown as PrismaClient
  const warnings: unknown[][] = []
  const previous = console.warn
  console.warn = (...values: unknown[]) => { warnings.push(values) }
  try {
    const names = await organizationPersonNames(unavailable, { ...input, presentation: 'committed' })([ownerId])
    assert.equal(names.get(ownerId), null)
    const [ack] = await boardSourceRecordsForViewer(unavailable, actor, [source()], undefined,
      { presentation: 'committed' })
    assert.equal(ack?.id, sourceId)
    assert.equal(ack?.name, 'Original source')
    assert.equal(ack?.connectionOwnerDisplayName, null)
    assert.equal(JSON.stringify(warnings).includes('sensitive'), false)
  } finally { console.warn = previous }
})

test('interactive ordinary names preserve private-agent concealment and share one owner read', async () => {
  const privateId = randomUUID()
  const prisma = { ...fake(), agent: { findMany: async () => [
    { id: privateId, name: 'Private agent name', visibility: 'private', ownerUserId: ownerId },
  ] } } as unknown as PrismaClient
  let calls = 0
  const names = organizationPersonNames(prisma, input, { readDisplay: async value => {
    calls += 1
    return { id: value.subject, name: 'Former member', deleted: false }
  } })
  const [view] = await projectTicketActors(prisma, [{ ...ticket(), agentId: privateId,
    assigneeAgentId: privateId, assigneeUserId: null, runId: randomUUID() }], {
    organizationId, teamId: actor.tenant.teamId!, viewerUserId: viewerId, personNames: names, projectHumanNames: true,
  })
  assert.equal(calls, 1)
  assert.equal(view?.agentId, null)
  assert.equal(view?.assigneeAgentId, null)
  assert.equal(view?.assigneeUserId, ownerId)
  assert.equal(view?.assigneeName, 'Former member')
  assert.equal(view?.assigneeDelegated, true)
  assert.equal(view?.runId, null)
})

test('missing/replaced proof, viewer refusal and upstream outage fail closed without copied names', async () => {
  for (const uoaIdentity of [undefined, { ...identity, organizationId: 'other' }, { ...identity, subject: 'replacement' }]) {
    await assert.rejects(organizationPersonNames(fake(), { ...input, uoaIdentity }, canonical('Canonical'))([ownerId]),
      (error: unknown) => error instanceof HistoricalPeopleReadError && error.statusCode === 403)
  }
  for (const status of [403, 503] as const) {
    await assert.rejects(organizationPersonNames(fake(), input,
      { readDisplay: async () => { throw new UoaRosterRejectedError('sensitive detail', status) } })([ownerId]),
    (error: unknown) => error instanceof HistoricalPeopleReadError && error.statusCode === status
      && !error.message.includes('sensitive'))
  }
})

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('real legacy task references retain assignment and history while canonical human names change', async () => {
  const prisma = new PrismaClient()
  const fixtureId = randomUUID()
  const orgId = randomUUID()
  const readerId = randomUUID()
  const assigneeId = randomUUID()
  let taskId: string | undefined
  let passed = false
  try {
    await prisma.organization.create({ data: { id: orgId, name: `ticket-people-${fixtureId}`, externalOrgId: fixtureId } })
    await prisma.user.createMany({ data: [readerId, assigneeId].map(id => ({ id, email: `${id}@test.local`,
      displayName: 'Copied legacy name', uoaSub: `subject-${id}` })) })
    const saved = await prisma.task.create({ data: { organizationId: orgId, title: 'Original task history',
      assigneeUserId: assigneeId, ownerUserId: assigneeId }, include: projectTaskInclude })
    taskId = saved.id
    const original = mapProjectTask(saved)
    const proof = { ...identity, organizationId: fixtureId, subject: `subject-${readerId}` }
    const names = organizationPersonNames(prisma, { organizationId: orgId, viewerUserId: readerId, uoaIdentity: proof },
      { readDisplay: async value => { assert.deepEqual(value.identity, proof)
        return { id: value.subject, name: null, deleted: false } } })
    const [view] = await projectTicketActors(prisma, [original], { organizationId: orgId,
      teamId: randomUUID(), viewerUserId: readerId, personNames: names, projectHumanNames: true })
    assert.equal(view?.assigneeName, null)
    assert.equal(view?.ownerName, null)
    assert.equal(view?.assigneeUserId, assigneeId)
    const retained = await prisma.task.findUniqueOrThrow({ where: { id: saved.id } })
    assert.equal(retained.title, 'Original task history')
    assert.equal(retained.ownerUserId, assigneeId)
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: assigneeId } })).displayName, 'Copied legacy name')
    passed = true
  } finally {
    try {
      if (passed) {
        await prisma.organization.delete({ where: { id: orgId } })
        await prisma.user.deleteMany({ where: { id: { in: [readerId, assigneeId] } } })
      } else console.warn('Failed ticket people fixture retained', { fixtureId, organizationId: orgId,
        taskId, viewerId: readerId, assigneeId })
    } finally { await prisma.$disconnect() }
  }
})
