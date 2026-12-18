import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing } from '@nessie/runtime'
import { createDashboardMembership } from '../src/services/dashboard-membership.js'
import { resolveDashboardActor } from '../src/services/dashboard-actor.js'

const encryption = 'dashboard-source-isolated-proof-key'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }
export const fixture = async (options: { guest?: boolean } = {}) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Product data' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
    externalTeamId: randomUUID(), name: null } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id } })
  const guestStanding = options.guest ? randomUUID() : null
  if (guestStanding) await prisma.guestSetup.create({
    data: { teamId: team.id, userId: user.id, standingId: guestStanding },
  })
  const proofId = randomUUID()
  const proofIds = [proofId]
  const identity = { subject: user.uoaSub!, organizationId: organization.externalOrgId!,
    teamId: team.externalTeamId!, tokenVersion: 4, assuranceCredentialId: proofId }
  await prisma.uoaAssuranceCredential.create({ data: { id: proofId, assuranceId: proofId,
    subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
    tokenVersion: identity.tokenVersion, clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', proofId) } })
  let inTransaction = false, requests = 0, outage = false, now = Date.now()
  const admission = createUoaHumanAdmission(prisma, { settings,
    assuranceResolver: createUoaAssuranceResolver(prisma, encryption), resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (url: URL) => {
      assert.equal(inTransaction, false, 'HTTP must precede locks')
      requests++
      if (outage) return new Response('{}', { status: 503 })
      return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
        ok: true, active: true, assurance_id: proofId, method: 'sso', policy_generation: 1,
        expires_at: new Date(now + 600_000).toISOString(), recheck_by: new Date(now + 60_000).toISOString(),
      } : { org: { org_id: identity.organizationId, org_role: guestStanding ? 'guest' : 'admin',
        teams: [identity.teamId], team_roles: { [identity.teamId]: guestStanding ? 'guest' : 'member' },
        ...(guestStanding ? { team_directory: [{ teamId: identity.teamId, role: 'guest',
          guestInvitation: { inviteId: guestStanding } }] } : {}) } }), { status: 200 })
    } }, () => now)
  const original = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: 'dashboard-source', uoaIdentity: identity } })
  const carried = (await prepareActorHumanAuthority(admission, original)).actorContext!
  assert.ok(carried)
  const actor = await resolveDashboardActor(prisma, { userId: user.id, organizationId: organization.id,
    sourceActor: carried, teamId: team.id })
  assert.ok(actor)
  const context = { prisma, actor, membership: createDashboardMembership(prisma,
    { authority: { sourceActor: carried, teamId: team.id } }) }
  return { prisma, organization, user, project, team, proofId, original, carried, admission, context,
    replacement: async () => {
      const replacementId = randomUUID(); proofIds.push(replacementId)
      await prisma.uoaAssuranceCredential.create({ data: { id: replacementId, assuranceId: replacementId,
        subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
        tokenVersion: identity.tokenVersion, clientDomain: settings.sourceDomain,
        expiresAt: new Date(Date.now() + 600_000),
        ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', replacementId) } })
      return prepareActorHumanAuthority(admission, { ...original, actionContext: { ...original.actionContext,
        uoaIdentity: { ...identity, assuranceCredentialId: replacementId } } })
    },
    requests: () => requests, advance: (ms: number) => { now += ms }, outage: () => { outage = true },
    tx: async <T>(run: (tx: import('@prisma/client').Prisma.TransactionClient) => Promise<T>) => {
      inTransaction = true
      try { return await prisma.$transaction(run) } finally { inTransaction = false }
    },
    cleanup: async () => {
      await prisma.dashboardDataSource.updateMany({ where: { organizationId: organization.id },
        data: { currentAuthorityEpochId: null } })
      await prisma.dashboardDataset.deleteMany({ where: { organizationId: organization.id } })
      await prisma.attachment.deleteMany({ where: { organizationId: organization.id } })
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: proofIds } } })
      await prisma.user.delete({ where: { id: user.id } })
      await prisma.$disconnect()
    } }
}
