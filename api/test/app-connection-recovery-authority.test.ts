import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, prepareActorHumanAuthority, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createUoaAssuranceFixture } from './fixtures/uoa-assurance-fixture.js'
import { getAppConnectionRecoveryState } from '../src/services/app-connection-recovery-state.js'

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = { authBaseUrl: 'https://uoa.example.test', clientSecret: 'fixture',
  configUrl: 'https://nessie.example.test/config', sourceDomain: 'nessie.example.test', kid: 'fixture',
  privateKeyPem: pair.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString() }

const fixture = async () => {
  const organizationId = randomUUID(), userId = randomUUID(), teamId = randomUUID(), instanceId = randomUUID()
  const custody = await createUoaAssuranceFixture({ subject: 'original-subject', organizationId: 'uoa-org',
    teamId: 'uoa-team', tokenVersion: 4 }, settings)
  const identity = custody.identity
  const database = new PrismaClient()
  let mode: 'allowed' | 'revoked' | 'outage' = 'allowed'
  let remoteReads = 0
  const actor = { actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
    tenant: { organizationId, teamId },
    actionContext: { requestId: randomUUID(), uoaIdentity: identity } } as AuthorizedActionContext
  const request = { mcpInstanceId: instanceId, recoveryCredentialRef: 'failed-ref', recoveryResumedAt: null,
    status: 'ready', threadId: randomUUID() }
  let instanceReads = 0, localReads = 0
  const credentialTeams: string[] = []
  const instance = { id: instanceId, scopeType: 'team', scopeId: teamId, lifecycleState: 'active',
    credentialRef: 'failed-ref', catalogEntry: {
      authMethod: 'api_key', authConfig: { method: 'api_key', headerName: 'X-Key', valuePrefix: '' },
    } }
  const prisma = {
    uoaAssuranceCredential: database.uoaAssuranceCredential,
    $queryRaw: database.$queryRaw.bind(database),
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    user: { findUnique: async () => ({ id: userId, uoaSub: identity.subject }) },
    organizationMember: { findUnique: async () => { localReads += 1; throw new Error('No local role authority') } },
    team: { findFirst: async () => ({ externalOrgId: 'uoa-org', externalTeamId: 'uoa-team', systemManaged: false }),
      findMany: async (args: { where: { externalOrgId: string;
      project: { organizationId: string }; externalTeamId: { in: string[] } } }) => {
      assert.equal(args.where.externalOrgId, 'uoa-org')
      assert.equal(args.where.project.organizationId, organizationId)
      return args.where.externalTeamId.in.includes('uoa-team') ? [{ id: teamId }] : []
    } },
    teamMember: { findMany: async () => { localReads += 1; throw new Error('No local membership authority') } },
    guestSetup: { count: async () => 0 },
    projectMember: { findMany: async () => [] }, channelMember: { findMany: async () => [] },
    thread: { findFirst: async () => ({ id: request.threadId }), findUnique: async () => ({ channelId: randomUUID() }) },
    // A shared room, not this person's own conversation with an agent.
    channel: { findFirst: async () => null },
    mcpServerInstance: { findMany: async () => [], findFirst: async () => { instanceReads += 1; return instance },
      findUnique: async () => instance },
    mcpServerCredentialOverride: { findUnique: async (args: { where: {
      instanceId_principalType_principalId: { principalType: string; principalId: string }
    } }) => {
      const principal = args.where.instanceId_principalType_principalId
      if (principal.principalType !== 'team') return null
      credentialTeams.push(principal.principalId)
      return { credentialRef: 'repaired-ref' }
    } },
    mcpCredentialFailure: { findUnique: async (args: { where: {
      instanceId_credentialRef: { credentialRef: string }
    } }) => args.where.instanceId_credentialRef.credentialRef === 'failed-ref' ? { failedAt: new Date(0) } : null },
    agentTriggerMcpDependency: { findMany: async () => [] },
  } as unknown as PrismaClient
  const dependencies = custody.depsFor(url => {
    remoteReads += 1
    if (mode === 'outage') throw new Error('Controlled identity outage')
    if (url.pathname === '/org/assurance/validate') return {
      ok: true, active: true, assurance_id: 'fixture-original', method: 'independent', policy_generation: 1,
      expires_at: new Date(Date.now() + 300_000).toISOString(), recheck_by: new Date(Date.now() + 60_000).toISOString(),
    }
    return { org: { org_id: 'uoa-org', org_role: 'member', teams: mode === 'revoked' ? [] : ['uoa-team'],
      team_roles: { 'uoa-team': 'member' } } }
  })
  const humanAuthority = createUoaHumanAdmission(prisma, dependencies)
  return { actor, request, prisma, teamId, credentialTeams, custody,
    close: async () => { await database.$disconnect(); await custody.close() },
    prepare: async (next: typeof mode) => {
      mode = next
      const prepared = await prepareActorHumanAuthority(humanAuthority, actor, { fresh: true })
      return prepared.actorContext ?? actor
    },
    deps: (next: typeof mode) => { mode = next; return dependencies },
    remoteReads: () => remoteReads,
    reads: () => ({ instanceReads, localReads }) }
}

test('saved recovery actors use fresh authority and the selected-team credential override', async t => {
  const f = await fixture()
  t.after(f.close)
  const actor = await f.prepare('allowed')
  const state = await getAppConnectionRecoveryState(f.prisma, actor, f.request, f.deps('allowed'))
  assert.equal(state?.recovered, true)
  assert.deepEqual(f.credentialTeams, [f.teamId])
  assert.equal(f.reads().localReads, 0)
})

test('a prepared recovery read performs no HTTP under locks and still rejects a changed stable principal binding', async t => {
  const f = await fixture()
  t.after(f.close)
  const actor = await f.prepare('allowed')
  const priorRemoteReads = f.remoteReads()
  let networkReads = 0
  const underLocks: ResolveLiveEntitlementsDeps = { ...f.deps('allowed'),
    fetchImpl: (async () => { networkReads += 1; throw new Error('No remote read under locks') }) as never }
  assert.equal((await getAppConnectionRecoveryState(f.prisma, actor, f.request, underLocks))?.recovered, true)
  f.prisma.user.findUnique = (async () => ({ id: f.actor.actor.actorId,
    uoaSub: 'different-subject' })) as typeof f.prisma.user.findUnique
  assert.equal(await getAppConnectionRecoveryState(f.prisma, actor, f.request, underLocks), null)
  assert.equal(networkReads, 0)
  assert.equal(f.remoteReads(), priorRemoteReads)
})

test('revocation, missing original proof and outage never disclose recovery from a local owner mirror', async () => {
  for (const mode of ['revoked', 'outage', 'missing-proof', 'missing-team'] as const) {
    const f = await fixture()
    try {
      if (mode === 'missing-proof') delete f.actor.actionContext.uoaIdentity
      if (mode === 'missing-team') delete f.actor.tenant.teamId
      const original = { ...f.request }
      const decision = mode === 'missing-proof' || mode === 'missing-team' ? 'allowed' : mode
      const actor = await f.prepare(decision)
      const state = await getAppConnectionRecoveryState(f.prisma, actor, f.request, f.deps(decision))
      assert.equal(state, null)
      assert.deepEqual(f.reads(), { instanceReads: 0, localReads: 0 })
      assert.deepEqual(f.request, original, 'denial leaves the recovery request intact')
      if (mode === 'outage') {
        const recovered = await f.prepare('allowed')
        assert.equal((await getAppConnectionRecoveryState(f.prisma, recovered, f.request, f.deps('allowed')))?.recovered, true,
          'the same request recovers after the authority service returns')
      }
    } finally { await f.close() }
  }
})
