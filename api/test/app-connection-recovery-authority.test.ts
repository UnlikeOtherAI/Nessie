import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { prepareUoaEntitlementRead, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { getAppConnectionRecoveryState } from '../src/services/app-connection-recovery-state.js'

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = { authBaseUrl: 'https://uoa.example.test', clientSecret: 'fixture',
  configUrl: 'https://nessie.example.test/config', sourceDomain: 'nessie.example.test', kid: 'fixture',
  privateKeyPem: pair.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString() }

const fixture = () => {
  const organizationId = randomUUID(), userId = randomUUID(), teamId = randomUUID(), instanceId = randomUUID()
  const identity = { subject: 'original-subject', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 4 }
  const actor = { actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
    tenant: { organizationId, teamId }, actionContext: { uoaIdentity: identity } } as AuthorizedActionContext
  const request = { mcpInstanceId: instanceId, recoveryCredentialRef: 'failed-ref', recoveryResumedAt: null,
    status: 'ready', threadId: randomUUID() }
  let instanceReads = 0, localReads = 0
  const credentialTeams: string[] = []
  const instance = { id: instanceId, scopeType: 'team', scopeId: teamId, lifecycleState: 'active',
    credentialRef: 'failed-ref', catalogEntry: {
      authMethod: 'api_key', authConfig: { method: 'api_key', headerName: 'X-Key', valuePrefix: '' },
    } }
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    productAccountLink: { findUnique: async () => ({ status: 'linked', uoaSub: identity.subject, uoaTokenVersion: 4 }) },
    organizationMember: { findUnique: async () => { localReads += 1; throw new Error('No local role authority') } },
    team: { findMany: async (args: { where: { OR?: Array<{ externalTeamId?: { in: string[] } }> } }) => {
      assert.ok(args.where.OR, 'a stale owner claim never selects an administrative scope expansion')
      return args.where.OR.some((clause) => clause.externalTeamId?.in.includes('uoa-team')) ? [{ id: teamId }] : []
    } },
    teamMember: { findMany: async () => [{ teamId }] },
    projectMember: { findMany: async () => [] }, channelMember: { findMany: async () => [] },
    thread: { findFirst: async () => ({ id: request.threadId }) },
    mcpServerInstance: { findFirst: async () => { instanceReads += 1; return instance },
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
  return { actor, request, prisma, teamId, credentialTeams,
    reads: () => ({ instanceReads, localReads }) }
}

const deps = (mode: 'allowed' | 'revoked' | 'outage'): ResolveLiveEntitlementsDeps => ({
  settings, resolveHost: async () => ['8.8.8.8'] as never,
  fetchImpl: (async () => {
    if (mode === 'outage') throw new Error('Controlled identity outage')
    return new Response(JSON.stringify({ org: {
      org_id: 'uoa-org', org_role: 'member', teams: mode === 'revoked' ? [] : ['uoa-team'],
    } }), { status: 200 })
  }) as never,
})

test('saved recovery actors use fresh authority and the selected-team credential override', async () => {
  const f = fixture()
  const state = await getAppConnectionRecoveryState(f.prisma, f.actor, f.request, deps('allowed'))
  assert.equal(state?.recovered, true)
  assert.deepEqual(f.credentialTeams, [f.teamId])
  assert.equal(f.reads().localReads, 0)
})

test('a prepared recovery read performs no HTTP under locks and still rejects a changed identity epoch', async () => {
  const f = fixture()
  const receipt = await prepareUoaEntitlementRead(f.prisma, {
    organizationId: f.actor.tenant.organizationId, userId: f.actor.actor.actorId,
    uoaIdentity: f.actor.actionContext.uoaIdentity,
  }, deps('allowed'))
  let networkReads = 0
  const underLocks: ResolveLiveEntitlementsDeps = { ...deps('allowed'), preparedUoaRead: receipt,
    fetchImpl: (async () => { networkReads += 1; throw new Error('No remote read under locks') }) as never }
  assert.equal((await getAppConnectionRecoveryState(f.prisma, f.actor, f.request, underLocks))?.recovered, true)
  f.prisma.productAccountLink.findUnique = (async () => ({ status: 'linked',
    uoaSub: 'original-subject', uoaTokenVersion: 5 })) as typeof f.prisma.productAccountLink.findUnique
  assert.equal(await getAppConnectionRecoveryState(f.prisma, f.actor, f.request, underLocks), null)
  assert.equal(networkReads, 0)
})

test('revocation, missing original proof and outage never disclose recovery from a local owner mirror', async () => {
  for (const mode of ['revoked', 'outage', 'missing-proof', 'missing-team'] as const) {
    const f = fixture()
    if (mode === 'missing-proof') delete f.actor.actionContext.uoaIdentity
    if (mode === 'missing-team') delete f.actor.tenant.teamId
    const original = { ...f.request }
    const state = await getAppConnectionRecoveryState(f.prisma, f.actor, f.request,
      deps(mode === 'missing-proof' || mode === 'missing-team' ? 'allowed' : mode))
    assert.equal(state, null)
    assert.deepEqual(f.reads(), { instanceReads: 0, localReads: 0 })
    assert.deepEqual(f.request, original, 'denial leaves the recovery request intact')
    if (mode === 'outage') {
      assert.equal((await getAppConnectionRecoveryState(f.prisma, f.actor, f.request, deps('allowed')))?.recovered, true,
        'the same request recovers after the authority service returns')
    }
  }
})
