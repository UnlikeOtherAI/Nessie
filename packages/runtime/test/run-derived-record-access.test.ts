import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { createRunDerivedRecordReader } from '../src/run-derived-record-access.js'
import { buildGrantPrisma } from './disclosure-access-fixture.js'

const viewer = { organizationId: 'org-1', teamId: 'team-1', userId: 'user-1', uoaIdentity: undefined }
const row = (id: string) => ({
  id, agentId: 'agent-1', basisScopes: [{ scopeId: 'project-1', scopeType: 'project' }],
  triggerMessage: null,
  thread: { channelId: 'channel-1', emailConversation: null, channel: {
    teamId: 'team-1', projectId: 'project-1', systemChannelType: null, agentMailbox: null,
    project: { teamId: 'team-1', teams: [] },
  } },
})

test('native cards short-circuit without any database or authority lookup', async () => {
  assert.deepEqual(await createRunDerivedRecordReader({} as PrismaClient, viewer).readMany([null, null]), [true, true])
})

for (const count of [50, 500]) test(`${count} run cards use bounded batches and reuse duplicate/epic references`, async () => {
  const base = buildGrantPrisma({ scopeGrants: [{ agentId: 'agent-1', grantedByUserId: 'granter-1',
    sourceScopeId: 'project-1', sourceScopeType: 'project' }] })
  const ids = Array.from({ length: count }, (_, index) => `run-${index}`)
  const queries: Array<{ where: { id: { in: string[] }; thread: { channel: Record<string, unknown> } } }> = []
  let viewerReads = 0
  base.prisma.projectMember.findMany = (async (args: { where: { userId: string } }) => {
    if (args.where.userId === viewer.userId) { viewerReads += 1; return [] }
    return [{ projectId: 'project-1' }]
  }) as never
  const prisma = { ...base.prisma, run: { findMany: async (args: (typeof queries)[number]) => {
    queries.push(args)
    return args.where.id.in.map(row)
  } } } as unknown as PrismaClient
  const reader = createRunDerivedRecordReader(prisma, viewer)
  const flags = await reader.readMany([...ids, ...ids, null])
  assert.equal(flags.length, 2 * count + 1)
  assert.ok(flags.every(Boolean))
  const afterCards = queries.length
  await Promise.all([reader.readMany(ids), reader.readMany(ids.slice().reverse())])
  assert.equal(queries.length, afterCards, 'same request epic/progress references use existing decisions')
  assert.equal(queries.length, Math.ceil(count / 256))
  assert.equal(viewerReads, queries.length)
  assert.equal(base.calls.filter((call) => call === 'scopeDisclosureGrant').length, queries.length)
  assert.equal(base.calls.filter((call) => call === 'organizationMember').length, 1 + queries.length,
    'one reader proof per request and one distinct granter resolution per bounded batch')
  for (const query of queries) {
    assert.ok(query.where.id.in.length <= 256)
    assert.deepEqual(query.where.thread.channel.AND, channelInTeamWhere(viewer.teamId).AND)
  }
  await createRunDerivedRecordReader(prisma, viewer).readMany([ids[0]!])
  assert.equal(queries.length, afterCards + 1, 'a new request rechecks grants and authority')
})

test('a proof for another human or selected team cannot authorize run cards', async () => {
  let queries = 0
  const prisma = { run: { findMany: async () => { queries += 1; return [] } } } as unknown as PrismaClient
  for (const proof of [
    { kind: 'local' as const, organizationId: 'org-1', userId: 'other-user' },
    { kind: 'uoa' as const, organizationId: 'org-1', userId: 'user-1', organizationRole: 'owner',
      teamIds: ['team-2'], teamRoles: {} },
  ]) {
    assert.deepEqual(await createRunDerivedRecordReader(prisma, { ...viewer, liveEntitlements: proof }).readMany(['run']),
      [false])
  }
  assert.equal(queries, 0)
})
