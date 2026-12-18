import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { decryptWithKeyRing, encryptWithKeyRing, toEncryptionKeyRing, UoaOrgRequestUnavailableError } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { issueAgentConnectionGrant } from '../src/services/mcp-agent/agent-connection-grant.js'
import { hashAgentCredential, verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { admitAgentTeam } from '../src/services/mcp-agent/agent-teams.js'

// A connection's further team holds its own UOA grant. Calls in that team must renew it as the
// program's own use (touch), or its idle clock would run out while the team is in use.
const KEY = 'isolated-test-encryption-key-with-sufficient-length'
const ORG = randomUUID()
const TEAM = randomUUID()
const USER = randomUUID()
const custodyId = randomUUID()
const requestId = randomUUID()
const identity = { subject: 'person', organizationId: 'uoa-org', teamId: 'uoa-team-b', tokenVersion: 3,
  assuranceCredentialId: custodyId }
const sealed = encryptWithKeyRing(toEncryptionKeyRing(KEY), 'uoa.assurance', 'grant-handle-b')
const custody = { id: custodyId, kind: 'agent_grant', agentGrantRequestId: requestId,
  assuranceId: `agent_grant:${requestId}`, clientDomain: 'nessie.example', subject: 'person',
  organizationId: 'uoa-org', teamId: 'uoa-team-b', tokenVersion: 3, revokedAt: null,
  expiresAt: new Date(Date.now() + 60_000), ...sealed }

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = { authBaseUrl: 'https://auth.example', clientSecret: 'secret',
  configUrl: 'https://nessie.example/config', kid: 'test', sourceDomain: 'nessie.example',
  privateKeyPem: keys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString() }

const base: AuthorizedActionContext = {
  actor: { actorId: USER, actorType: 'user', roles: ['member'] },
  tenant: { organizationId: ORG, projectId: randomUUID(), teamId: randomUUID() },
  actionContext: { requestId: randomUUID() },
} as AuthorizedActionContext

const verifyFurtherTeamGrant = async (role: 'member' | 'guest') => {
  const renewed = new Date(Date.now() + 90 * 24 * 60 * 60_000)
  const slid: unknown[] = []
  const bodies: Record<string, unknown>[] = []
  let rosterReads = 0
  const prisma = {
    scopedSetting: { findMany: async () => [] },
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    team: {
      findUnique: async () => ({ externalOrgId: 'uoa-org', externalTeamId: 'uoa-team-b',
        project: { deletedAt: null, organizationId: ORG } }),
      findFirst: async () => ({ externalTeamId: 'uoa-team-b' }),
      count: async ({ where }: { where: { guestSetups: { some: { standingId: string } } } }) =>
        Number(where.guestSetups.some.standingId === 'current-invitation'),
    },
    teamMember: { findUnique: async () => null },
    projectMember: { findUnique: async () => null },
    user: { findUnique: async () => ({ tokenVersion: 3, uoaSub: 'person' }) },
    uoaAssuranceCredential: {
      findUnique: async () => custody,
      updateMany: async (args: unknown) => { slid.push(args); return { count: 1 } },
    },
  } as unknown as PrismaClient
  const admitted = await admitAgentTeam(prisma, {
    base, team: { home: false, name: 'B', projectId: randomUUID(), teamId: TEAM, uoaIdentity: identity },
  }, async (organizationId, suppliedIdentity) => {
    assert.equal(role, 'guest')
    assert.equal(organizationId, identity.organizationId)
    assert.deepEqual(suppliedIdentity, identity)
    rosterReads += 1
    return { status: 'allowed', role: 'member', externalTeamIds: [identity.teamId],
      teamRoles: { [identity.teamId]: 'guest' }, guest: { standingId: 'current-invitation', clientReference: null } }
  }, {
    encryptionKeyRing: KEY, assuranceResolver: async () => 'unused', apiPublicUrl: 'https://api.nessie.example',
    settings, request: { resolveHost: async () => ['93.184.216.34'], fetchImpl: async (_url: URL, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify({ idle_expires_at: renewed.toISOString(), expires_at: renewed.toISOString(),
        org: { org_id: 'uoa-org', org_role: role, teams: ['uoa-team-b'], team_roles: { 'uoa-team-b': role } } }),
      { status: 200 })
    } },
  })
  assert.equal(admitted.ok, true, JSON.stringify(admitted))
  assert.equal(rosterReads, role === 'guest' ? 1 : 0)
  assert.deepEqual(bodies, [{ request_id: requestId, touch: true }], 'the team\'s own call touches its grant')
  assert.equal(slid.length, 1, 'the custody deadline follows UOA\'s answer')
}

test('a member call in a further team renews the grant and slides its deadline', () => verifyFurtherTeamGrant('member'))
test('a guest call in a further team also verifies the live invitation', () => verifyFurtherTeamGrant('guest'))

test('without grant settings a grant-backed team is refused, not admitted on the session roster', async () => {
  const prisma = {
    scopedSetting: { findMany: async () => [] },
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    team: { findUnique: async () => ({ externalOrgId: 'uoa-org', externalTeamId: 'uoa-team-b',
      project: { deletedAt: null, organizationId: ORG } }) },
    teamMember: { findUnique: async () => null },
    projectMember: { findUnique: async () => null },
    uoaAssuranceCredential: { findUnique: async () => custody },
  } as unknown as PrismaClient
  const admitted = await admitAgentTeam(prisma, {
    base, team: { home: false, name: 'B', projectId: randomUUID(), teamId: TEAM, uoaIdentity: identity },
  }, async () => { throw new Error('a grant-backed team never reads the session roster') })
  assert.equal(admitted.ok, false)
})

test('an issued grant keeps its handle only sealed, never in a plain column', async () => {
  let created: Record<string, unknown> | undefined
  const tx = { uoaAssuranceCredential: { create: async ({ data }: { data: Record<string, unknown> }) => {
    created = data
    return data
  } } } as unknown as Pick<PrismaClient, 'uoaAssuranceCredential'>
  const issued = await issueAgentConnectionGrant(tx, {
    encryptionKeyRing: KEY, assuranceResolver: async () => 'live-session-reference-from-sign-in',
    apiPublicUrl: 'https://api.nessie.example', settings,
    request: { resolveHost: async () => ['93.184.216.34'], fetchImpl: async () => new Response(JSON.stringify({
      grant_handle: 'secret-grant-handle', idle_expires_at: '2027-02-20T00:00:00.000Z',
      expires_at: '2027-02-20T00:00:00.000Z', team_avatar_upload: true }), { status: 201 }) },
  }, { identity, approvalId: randomUUID(), connectionId: randomUUID(), teamAvatarUpload: true })
  assert.ok(issued)
  assert.ok(created)
  assert.equal(created.teamAvatarUpload, true)
  const plain = Object.entries(created!).filter(([key]) => !['ciphertext', 'iv', 'authTag'].includes(key))
  assert.ok(plain.every(([, value]) => !String(value).includes('secret-grant-handle')),
    'the handle appears in no column but the sealed ciphertext')
  assert.equal(decryptWithKeyRing(toEncryptionKeyRing(KEY), 'uoa.assurance', {
    ciphertext: String(created!.ciphertext), iv: String(created!.iv), authTag: String(created!.authTag),
  }).plaintext, 'secret-grant-handle')
})

test('avatar grant issuance leaves approval retryable when UOA configuration is unavailable', async () => {
  const tx = { uoaAssuranceCredential: { create: async () => {
    assert.fail('a failed grant must not write custody')
  } } } as unknown as Pick<PrismaClient, 'uoaAssuranceCredential'>
  const issue = (body: object) => issueAgentConnectionGrant(tx, {
    encryptionKeyRing: KEY, assuranceResolver: async () => 'live-session-reference-from-sign-in',
    apiPublicUrl: 'https://api.nessie.example', settings,
    request: { resolveHost: async () => ['93.184.216.34'], fetchImpl: async () => new Response(
      JSON.stringify(body), { status: 400, headers: { 'content-type': 'application/json' } },
    ) },
  }, { identity, approvalId: randomUUID(), connectionId: randomUUID(), teamAvatarUpload: true })

  await assert.rejects(issue({ code: 'CONFIG_FETCH_FAILED' }), UoaOrgRequestUnavailableError)
  await assert.rejects(issue({}), UoaOrgRequestUnavailableError)
  assert.equal(await issue({ code: 'SSO_TEAM_REAUTH_REQUIRED' }), null)
})

test('a session-bound device can still reach its separately approved team after losing its original team', async () => {
  const token = 'device-bearer'
  const expiresAt = new Date(Date.now() + 60_000)
  const home = { ...identity, teamId: 'removed-team', assuranceCredentialId: randomUUID() }
  const credential = { id: randomUUID(), organizationId: ORG, userId: USER, projectId: randomUUID(),
    teamId: null, tokenHash: hashAgentCredential(token), tokenVersion: 3, expiresAt,
    uoaIdentity: home, scopes: ['boards_read'], allTeams: false, _count: { teams: 1 } }
  const proof = { ...custody, kind: 'session', teamId: home.teamId, expiresAt }
  let allow = true
  const prisma = {
    agentAccessCredential: { findUnique: async () => credential },
    agentAccessCredentialTeam: { findMany: async () => [{ uoaIdentity: identity }] },
    organization: { findUnique: async () => ({ externalOrgId: home.organizationId }) },
    user: { findUnique: async () => ({ tokenVersion: 3, uoaSub: home.subject }) },
    uoaAssuranceCredential: { findUnique: async () => proof, updateMany: async () => ({ count: 0 }),
      findMany: async ({ where }: { where: unknown }) => {
        assert.deepEqual(where, { id: { in: [custodyId] }, kind: 'agent_grant', revokedAt: null,
          subject: home.subject, tokenVersion: home.tokenVersion })
        return [custody]
      } },
  } as unknown as PrismaClient
  const check = () => verifyAgentAccessCredential(prisma, token, async () => ({ status: 'forbidden' }), {
    encryptionKeyRing: KEY, assuranceResolver: async () => 'unused', apiPublicUrl: 'https://api.nessie.example', settings,
    request: { resolveHost: async () => ['93.184.216.34'], fetchImpl: async (_url, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)), { request_id: requestId, touch: false, connection_only: true })
      const answer = { expires_at: expiresAt.toISOString(), idle_expires_at: expiresAt.toISOString() }
      return new Response(JSON.stringify(answer), { status: allow ? 200 : 403 })
    } },
  })
  const live = await check()
  assert.ok(live.ok)
  assert.deepEqual(live.actorContext.actor.roles, [])
  allow = false
  assert.equal((await check()).ok, false)
})
