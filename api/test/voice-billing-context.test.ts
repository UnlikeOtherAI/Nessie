import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient, VoiceSession } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { voiceSessionBillingContext } from '../src/services/voice/voice-session-access.js'
import { VoiceSessionError } from '../src/services/voice/voice-session-caps.js'

const ids = {
  org: '00000000-0000-4000-8000-000000000001',
  user: '00000000-0000-4000-8000-000000000002',
  oldTeam: '00000000-0000-4000-8000-000000000003',
  newTeam: '00000000-0000-4000-8000-000000000004',
  project: '00000000-0000-4000-8000-000000000005',
}
const call = {
  channelId: '00000000-0000-4000-8000-000000000006',
  userId: ids.user,
  uoaSubject: 'subject-a',
  uoaOrganizationId: 'external-org',
  uoaTeamId: 'external-team-a',
  uoaTokenVersion: 3,
  uoaAssuranceCredentialId: '00000000-0000-4000-8000-000000000007',
} as VoiceSession
const actor = (identity: AuthorizedActionContext['actionContext']['uoaIdentity']): AuthorizedActionContext => ({
  actor: { actorId: ids.user, actorType: 'user' },
  tenant: { organizationId: ids.org, projectId: ids.project, teamId: ids.newTeam },
  actionContext: { requestId: 'voice-context-test', teamId: ids.newTeam, uoaIdentity: identity },
}) as AuthorizedActionContext
const prisma = (options: { proofRevoked?: boolean; teamPresent?: boolean } = {}): PrismaClient => ({
  user: { findUnique: async () => ({ tokenVersion: 0, uoaSub: 'subject-a' }) },
  organization: { findUnique: async () => ({ externalOrgId: 'external-org' }) },
  organizationMember: { findUnique: async () => null },
  uoaAssuranceCredential: { findUnique: async () => ({ subject: 'subject-a', organizationId: 'external-org',
    teamId: 'external-team-a', tokenVersion: 3, revokedAt: options.proofRevoked ? new Date() : null,
    expiresAt: new Date(Date.now() + 60_000) }) },
  channel: { findUnique: async () => ({ teamId: ids.oldTeam, projectId: ids.project }) },
  team: { findFirst: async () => options.teamPresent === false ? null : ({
    externalTeamId: 'external-team-a', externalOrgId: 'external-org', id: ids.oldTeam, projectId: ids.project, project: {
      id: ids.project, organizationId: ids.org,
      organization: { members: [{ role: 'member' }] },
    },
  }) },
  productAccountLink: { findUnique: async () => ({
    id: 'link', status: 'linked', uoaSub: 'subject-a', uoaTokenVersion: 99,
  }) },
}) as unknown as PrismaClient
const identity = { subject: 'subject-a', organizationId: 'external-org',
  teamId: 'external-team-b', tokenVersion: 4 }

test('a durable call cannot reconstruct a missing or different current human identity', async () => {
  for (const candidate of [undefined, { ...identity, subject: 'subject-b' }]) {
    await assert.rejects(voiceSessionBillingContext(prisma(), actor(candidate), call),
      (error: unknown) => error instanceof VoiceSessionError
        && error.code === 'VOICE_SESSION_IDENTITY_CHANGED')
  }
})

test('a switched team replays old usage with the original local and UOA tuple', async () => {
  const restored = await voiceSessionBillingContext(prisma(), actor(identity), call)
  assert.equal(restored.tenant.teamId, ids.oldTeam)
  assert.equal(restored.actionContext.teamId, ids.oldTeam)
  assert.deepEqual(restored.actionContext.uoaIdentity, {
    subject: 'subject-a', organizationId: 'external-org',
    teamId: 'external-team-a', tokenVersion: 3, assuranceCredentialId: call.uoaAssuranceCredentialId,
  })
})

test('credential rotation rechecks the original proof and selected team without borrowing a later login', async () => {
  const deps = { authorize: async (_org: string, proof: unknown) => {
    assert.equal((proof as { tokenVersion: number }).tokenVersion, 3)
    return { status: 'allowed' as const, role: 'member', externalTeamIds: ['external-team-a'],
      teamRoles: { 'external-team-a': 'member' } }
  } }
  for (const options of [{ teamPresent: false }, { proofRevoked: true }]) {
    await assert.rejects(voiceSessionBillingContext(prisma(options), actor(identity), call, true, deps),
      (error: unknown) => error instanceof VoiceSessionError
        && error.code === 'VOICE_SESSION_TEAM_REVOKED')
  }
  const valid = await voiceSessionBillingContext(prisma(), actor(identity), call, true, deps)
  assert.equal(valid.actionContext.uoaIdentity?.teamId, 'external-team-a')
})
