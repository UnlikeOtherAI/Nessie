import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing } from '@nessie/runtime'

const settings = { authBaseUrl: 'https://uoa.example.test', clientSecret: 'fixture',
  configUrl: 'https://nessie.example.test/config', kid: 'kid-1', sourceDomain: 'nessie.example.test',
  privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    .export({ format: 'pem', type: 'pkcs8' }).toString() }

/** Real admission/custody/carrier; fake persistence contains no membership or profile mirror. */
export const mcpOriginalAuthorityFixture = async (answer: () => Promise<Response>) => {
  const identity = { organizationId: 'uoa-org', subject: 'subject-1', teamId: 'uoa-team-a',
    tokenVersion: 4, assuranceCredentialId: randomUUID() }
  let revokedAt: Date | null = null
  const custody = () => ({ ...identity, id: identity.assuranceCredentialId,
    assuranceId: identity.assuranceCredentialId,
    clientDomain: settings.sourceDomain, revokedAt, expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing('mcp-original-proof-fixture'), 'uoa.assurance', 'opaque-ref') })
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: identity.organizationId }) },
    user: { findUnique: async () => ({ uoaSub: identity.subject }) },
    organizationMember: { findUnique: async () => { throw new Error('no local UOA membership authority') } },
    teamMember: { findMany: async () => [] },
    productAccountLink: { findUnique: async () => { throw new Error('no latest-login adoption') } },
    team: {
      findFirst: async () => ({ externalOrgId: identity.organizationId,
        externalTeamId: identity.teamId, systemManaged: false }),
      findMany: async ({ where }: { where: { externalTeamId: { in: string[] } } }) =>
        where.externalTeamId.in.map(id => ({ id: id === 'uoa-team-a' ? 'team-a' : 'team-x' })),
    },
    uoaAssuranceCredential: { findUnique: async () => custody() },
    $queryRaw: async () => [custody()],
    guestSetup: { count: async () => 0 },
    projectMember: { findMany: async () => [{ projectId: 'project-1' }] },
    channelMember: { findMany: async () => [{ channelId: 'channel-1' }] },
    mcpServerInstance: { findMany: async () => [] },
  } as unknown as PrismaClient
  const admission = createUoaHumanAdmission(prisma, { settings,
    assuranceResolver: createUoaAssuranceResolver(prisma, 'mcp-original-proof-fixture'),
    resolveHost: async () => ['8.8.8.8'], fetchImpl: async (url: URL) => {
      if (url.pathname === '/org/assurance/validate') return new Response(JSON.stringify({ ok: true, active: true,
        assurance_id: identity.assuranceCredentialId, method: 'sso', policy_generation: 1,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        recheck_by: new Date(Date.now() + 60_000).toISOString() }))
      const response = await answer()
      if (!response.ok) return response
      const body = await response.json() as { org: { teams: string[]; team_roles?: Record<string, string> } }
      body.org.team_roles = Object.fromEntries(body.org.teams.map(id => [id, 'member']))
      return new Response(JSON.stringify(body))
    } })
  const original = { actor: { actorType: 'agent', actorId: 'agent-1' },
    tenant: { organizationId: 'org-1', teamId: 'team-a' },
    actionContext: { effectiveUserId: 'user-creator', uoaIdentity: identity } } as AuthorizedActionContext
  const prepared = await prepareActorHumanAuthority(admission, original)
  return { prisma, original, actor: prepared.actorContext ?? original,
    revoke: () => { revokedAt = new Date() },
    assertPrepared: () => assert.ok(prepared.actorContext) }
}
