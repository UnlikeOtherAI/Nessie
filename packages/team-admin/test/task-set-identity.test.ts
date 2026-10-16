import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { assertTaskSetActor } from '../src/task-set-authority.js'

const organizationId = randomUUID()
const userId = randomUUID()
const teamA = randomUUID()
const teamB = randomUUID()
const identity = { subject: 'stable-subject', organizationId: 'uoa-org', teamId: 'uoa-team-a', tokenVersion: 1 }
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = {
  authBaseUrl: 'https://uoa.example.test', clientSecret: 'secret',
  configUrl: 'https://nessie.example.test/config', kid: 'kid-1',
  privateKeyPem: keys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString(),
  sourceDomain: 'nessie.example.test',
}
const liveResponse = (teams: string[]) => async () => new Response(JSON.stringify({ org: {
  org_id: 'uoa-org', org_role: 'member', teams,
} }), { status: 200 })

const actor = (input: { selectedTeamId: string; identity?: typeof identity; effectiveUserId?: string;
  actorType?: 'user' | 'agent' }) => AuthorizedActionContextSchema.parse({
  actor: { actorType: input.actorType ?? 'user', actorId: userId },
  tenant: { organizationId, teamId: input.selectedTeamId },
  actionContext: { requestId: randomUUID(), ...(input.identity ? { uoaIdentity: input.identity } : {}),
    ...(input.effectiveUserId ? { effectiveUserId: input.effectiveUserId } : {}) },
})

const fixture = (input: { externalOrgId?: string | null; linkSubject?: string; linkVersion?: number;
  uoaTeamIds?: string[]; localMember?: boolean } = {}) => ({
  organization: { findUnique: async () => ({ externalOrgId: input.externalOrgId === undefined
    ? 'uoa-org' : input.externalOrgId }) },
  organizationMember: { findFirst: async () => ({ id: 'local-member' }) },
  productAccountLink: { findUnique: async () => ({ status: 'linked', activeOrgId: 'uoa-org',
    activeTeamId: 'uoa-team-a', uoaSub: input.linkSubject ?? identity.subject,
    uoaTokenVersion: input.linkVersion ?? identity.tokenVersion }) },
  team: {
    findMany: async (query: { where: { externalTeamId: { in: string[] } } }) =>
      query.where.externalTeamId.in.flatMap(id => id === 'uoa-team-a' ? [{ id: teamA }] : []),
    findFirst: async ({ where }: { where: { id: string } }) => {
      if (where.id !== teamA && where.id !== teamB) return null
      return input.externalOrgId === null
        ? { id: where.id, externalOrgId: null, externalTeamId: null }
        : { id: where.id, externalOrgId: 'uoa-org',
          externalTeamId: where.id === teamA ? 'uoa-team-a' : 'uoa-team-b' }
    },
  },
  teamMember: { findUnique: async () => input.localMember ? { userId } : null },
}) as unknown as PrismaClient

const resolverDeps = (fetchImpl: typeof fetch) => ({ settings, fetchImpl,
  resolveHost: async () => ['8.8.8.8'] as never })

test('task-set admission enforces current selected-team authority for human and agent callers', async () => {
  const deps = resolverDeps(liveResponse(['uoa-team-a']))
  const admitted = await assertTaskSetActor(fixture(), actor({ selectedTeamId: teamA, identity }), deps)
  assert.equal(admitted.decision.status, 'allowed')
  await assert.rejects(assertTaskSetActor(fixture(), actor({ selectedTeamId: teamB, identity }), deps),
    { code: 'TASK_SET_AUTHORIZATION' }, 'org membership cannot authorize a different selected team')
  await assert.rejects(assertTaskSetActor(fixture(), actor({ selectedTeamId: teamA, identity }),
    resolverDeps(liveResponse([]))), { code: 'TASK_SET_AUTHORIZATION' }, 'a revoked team is denied')

  const agent = actor({ selectedTeamId: teamA, actorType: 'agent', effectiveUserId: userId })
  const background = await assertTaskSetActor(fixture(), agent, deps)
  assert.equal(background.decision.status, 'allowed', 'agent-owned work may use its linked stored identity')
  assert.deepEqual(background.identityOptions, { allowStoredIdentity: true })
})

test('foreign effective users never inherit the actor identity or stored-link fallback', async () => {
  let requests = 0
  const foreignUserId = randomUUID()
  const foreignActor = actor({ selectedTeamId: teamA, identity, effectiveUserId: foreignUserId })
  await assert.rejects(assertTaskSetActor(fixture(), foreignActor, resolverDeps(async () => {
    requests += 1
    return liveResponse(['uoa-team-a'])()
  })), { code: 'TASK_SET_AUTHORIZATION' })
  assert.equal(requests, 0, 'mismatched effective user is denied before using its stored link or fetching UOA')
})

test('genuine local task-set access still requires the selected local team membership', async () => {
  const localActor = actor({ selectedTeamId: teamA })
  const allowed = await assertTaskSetActor(fixture({ externalOrgId: null, localMember: true }), localActor,
    { settings: null, uoaConfigured: false })
  assert.equal(allowed.decision.status, 'allowed')
  await assert.rejects(assertTaskSetActor(fixture({ externalOrgId: null }), localActor,
    { settings: null, uoaConfigured: false }), { code: 'TASK_SET_AUTHORIZATION' })
})

test('a UOA outage is retryable and a fresh authority response restores task-set admission', async () => {
  const human = actor({ selectedTeamId: teamA, identity })
  await assert.rejects(assertTaskSetActor(fixture(), human,
    resolverDeps(async () => new Response('temporarily unavailable', { status: 503 }))),
  error => error instanceof Error && 'statusCode' in error && error.statusCode === 503
    && 'retryable' in error && error.retryable === true)
  const recovered = await assertTaskSetActor(fixture(), human, resolverDeps(liveResponse(['uoa-team-a'])))
  assert.equal(recovered.decision.status, 'allowed')
})
