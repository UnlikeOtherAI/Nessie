import assert from 'node:assert/strict'
import test from 'node:test'
import { generateKeyPairSync } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { createRunDerivedRecordReader } from '../src/run-derived-record-access.js'
import { buildGrantPrisma } from './disclosure-access-fixture.js'
import { resolveLiveEntitlements } from '../src/uoa-live-entitlements.js'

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

test('the canonical signed UOA proof admits a batch and the next revoked proof denies it', async () => {
  const base = buildGrantPrisma()
  base.prisma.organization.findUnique = (async () => ({ externalOrgId: 'uoa-org' })) as never
  base.prisma.productAccountLink.findUnique = (async () => ({
    status: 'linked', uoaSub: 'subject-1', uoaTokenVersion: 4,
  })) as never
  base.prisma.team.findMany = (async () => [{ id: 'team-1' }]) as never
  let runQueries = 0
  const prisma = { ...base.prisma, run: { findMany: async () => {
    runQueries += 1
    return [{ ...row('run-1'), basisScopes: [{ scopeId: 'team-1', scopeType: 'team' }] }]
  } } } as unknown as PrismaClient
  const identity = { organizationId: 'uoa-org', subject: 'subject-1', teamId: 'uoa-team-1', tokenVersion: 4 }
  const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    .export({ format: 'pem', type: 'pkcs1' }).toString()
  let revoked = false
  let wireReads = 0
  const deps = {
    settings: { authBaseUrl: 'https://uoa.example.test', clientSecret: 'synthetic', configUrl: 'https://nessie.example.test/config',
      kid: 'perf05', privateKeyPem, sourceDomain: 'nessie.example.test' },
    resolveHost: async () => ['8.8.8.8'] as never,
    fetchImpl: (async (_url: unknown, init: RequestInit | undefined) => {
      wireReads += 1
      assert.ok(new Headers(init?.headers).get('x-uoa-subject-assertion'))
      return new Response(JSON.stringify(revoked ? { code: 'SUBJECT_REVOKED' } : {
        org: { org_id: 'uoa-org', org_role: 'admin', teams: ['uoa-team-1'] },
      }), { status: revoked ? 403 : 200 })
    }) as never,
  }
  const input = { ...viewer, uoaIdentity: identity }
  const live = await resolveLiveEntitlements(prisma, input, deps)
  assert.equal(live.kind, 'uoa')
  assert.deepEqual(await createRunDerivedRecordReader(prisma, { ...input, liveEntitlements: live })
    .readMany(Array.from({ length: 500 }, () => 'run-1')), Array.from({ length: 500 }, () => true))
  assert.equal(runQueries, 1)
  revoked = true
  const nextProof = await resolveLiveEntitlements(prisma, input, deps)
  assert.deepEqual(nextProof, { kind: 'denied' })
  assert.deepEqual(await createRunDerivedRecordReader(prisma, { ...input, liveEntitlements: nextProof })
    .readMany(['run-1']), [false])
  assert.equal(wireReads, 2)
  assert.equal(runQueries, 1, 'revocation cannot reuse an earlier request decision')
})
