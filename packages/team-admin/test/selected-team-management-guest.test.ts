import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'

import type { PinnedFetch } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { resolveSelectedTeamManagement } from '../src/selected-team-management.js'
import { UoaRosterRejectedError } from '../src/uoa-org-request.js'

const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  format: 'pem', type: 'pkcs8',
})
Object.assign(process.env, {
  UOA_BASE_URL: 'https://uoa.test',
  UOA_CLIENT_SECRET: 'test-client-secret',
  UOA_CONFIG_JWT_KID: 'test-kid',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(String(privateKey)).toString('base64'),
  UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt',
  UOA_DOMAIN: 'nessie.test',
  UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
})

const identity = { organizationId: 'org_acme', subject: 'guest-sub', teamId: 'team_one', tokenVersion: 1 }
const actor = {
  actor: { actorType: 'user', actorId: 'local-guest', roles: ['member'] },
  tenant: { organizationId: 'local-org', teamId: 'local-team' },
  actionContext: { requestId: 'request', uoaIdentity: identity },
} as unknown as AuthorizedActionContext
const prisma = {
  organization: { findUniqueOrThrow: async () => ({ externalOrgId: identity.organizationId }) },
  team: { findFirst: async () => ({ externalTeamId: identity.teamId }) },
} as unknown as PrismaClient
const json = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), {
  status, headers: { 'content-type': 'application/json' },
})
const guestMe = {
  org: { org_id: identity.organizationId, org_role: 'guest', teams: [identity.teamId],
    team_roles: { [identity.teamId]: 'guest' },
    team_directory: [{ teamId: identity.teamId, orgId: identity.organizationId, role: 'guest',
      guestInvitation: { inviteId: 'invite-1', clientReference: null } }] },
}

/** UnlikeOtherAI as it answers a guest: `/org/me`, and a refusal for every organisation route. */
const uoaForGuest = (paths: string[]) => ({
  assuranceResolver: async () => null,
  resolveHost: async () => ['93.184.216.34'],
  fetchImpl: (async (url: URL) => {
    paths.push(url.pathname)
    if (url.pathname === '/org/me') return json(guestMe)
    return json({ error: 'FORBIDDEN', message: 'INSUFFICIENT_ORG_ROLE' }, 403)
  }) as PinnedFetch,
})

test('a guest of the session’s team is a member who manages nothing, read from /org/me alone', async () => {
  const paths: string[] = []
  const access = await resolveSelectedTeamManagement(prisma, actor, uoaForGuest(paths) as never)
  assert.deepEqual(access, { teamId: 'local-team', canManageOrganization: false, canManageTeam: false,
    isTeamMember: true })
  assert.deepEqual(paths, ['/org/me'])
})

test('a guest standing in another team proves nothing about the selected one', async () => {
  const paths: string[] = []
  const elsewhere = { ...actor, actionContext: { ...actor.actionContext,
    uoaIdentity: { ...identity, teamId: 'team_two' } } } as AuthorizedActionContext
  const otherTeam = { ...prisma, team: { findFirst: async () => ({ externalTeamId: 'team_two' }) } } as unknown as PrismaClient
  await assert.rejects(resolveSelectedTeamManagement(otherTeam, elsewhere, uoaForGuest(paths) as never),
    UoaRosterRejectedError)
  assert.ok(paths.some(path => path.startsWith('/org/organisations/')))
})
