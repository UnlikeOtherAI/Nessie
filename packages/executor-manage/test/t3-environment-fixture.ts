import { generateKeyPairSync, randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import {
  createUoaAssuranceResolver, createUoaHumanAdmission, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing,
} from '@nessie/runtime'
import { seedLeaseWorld } from './lease-fixture.js'

/** Synthetic UOA transport, real admission/custody/Prisma. No injected allow receipt. */
export const seedT3EnvironmentWorld = async (prisma: PrismaClient) => {
  const world = await seedLeaseWorld(prisma, { scope: 'private', pairingOwner: 'holder' })
  const externalOrgId = randomUUID(), externalTeamId = randomUUID()
  const teamId = world.holderContext.tenant.teamId!
  const environmentId = `environment:${randomUUID()}`
  const routeKey = randomUUID()
  const threadId = `mcp:原文/${randomUUID()}`
  const sessionId = randomUUID()
  const physicalRootKey = `physical:${randomUUID()}`
  const users = [world.holderId, world.adminId, world.memberId]
  const credentials = new Map(users.map(id => [id, randomUUID()]))
  const allowed = new Set(users)
  const encryption = 't3-environment-isolated-fixture'
  const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
    configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture',
    privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      type: 'pkcs8', format: 'pem' }).toString() }
  // An actual legacy local observation/share survives the UOA cutover without
  // acquiring original ownership. Bound tenants cannot create unknown shares.
  await prisma.executorHostSession.create({ data: { executorId: world.executorId, sessionId,
    ownerKey: `sha256:${'a'.repeat(64)}`, title: 'Synthetic retained session', agent: 'codex', root: 'fixture',
    status: 'idle', reportedAt: new Date(), requestedUntil: new Date(0) } })
  await prisma.executorHostSessionShare.create({ data: { executorId: world.executorId, sessionId,
    userId: world.memberId, teamId, grantedByUserId: world.holderId } })
  await prisma.organization.update({ where: { id: world.organizationId }, data: { externalOrgId } })
  await prisma.team.update({ where: { id: teamId }, data: { externalOrgId, externalTeamId } })
  await prisma.executor.update({ where: { id: world.executorId }, data: { pairingTeamId: externalTeamId,
    activeConnectionEpoch: 9007199254740993n } })
  for (const userId of users) {
    await prisma.user.update({ where: { id: userId }, data: { uoaSub: userId, email: null, displayName: null } })
    await prisma.uoaAssuranceCredential.create({ data: {
      id: credentials.get(userId)!, assuranceId: userId, subject: userId, organizationId: externalOrgId,
      teamId: externalTeamId, tokenVersion: 1, clientDomain: settings.sourceDomain,
      expiresAt: new Date(Date.now() + 600_000),
      ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', `fixture-${userId}`),
    } })
  }
  await prisma.organizationMember.deleteMany({ where: { organizationId: world.organizationId } })
  await prisma.executorT3Environment.create({ data: { executorId: world.executorId, environmentId, routeKey } })
  await prisma.executorT3SourceRoot.create({ data: { executorId: world.executorId, environmentId,
    physicalRootKey, availability: 'available', captureGeneration: 'capture:one' } })
  // Completion is a separate write, exactly as the migration requires.
  await prisma.executorT3SourceRoot.update({ where: {
    executorId_physicalRootKey: { executorId: world.executorId, physicalRootKey },
  }, data: { catalogCompleteGeneration: 'capture:one', legacyHydratedGeneration: 'capture:one' } })
  await prisma.executorT3SessionSource.create({ data: { executorId: world.executorId, environmentId,
    threadId, sessionId, sourceKind: 't3_v2', sourceStorageKey: `source:${randomUUID()}`,
    sourceSchemaVersion: 2, physicalRootKey, captureGeneration: 'capture:one' } })
  const admission = createUoaHumanAdmission(prisma, { settings,
    assuranceResolver: createUoaAssuranceResolver(prisma, encryption), resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (url: URL, init) => {
      const assertion = new Headers(init?.headers).get('x-uoa-subject-assertion')!
      const subject = (JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString()) as { sub: string }).sub
      return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
        ok: true, active: true, assurance_id: subject, method: 'sso', policy_generation: 1,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        recheck_by: new Date(Date.now() + 60_000).toISOString(),
      } : { org: { org_id: externalOrgId, org_role: subject === world.adminId ? 'admin' : 'member',
        teams: allowed.has(subject) ? [externalTeamId] : [], team_roles: { [externalTeamId]: 'member' } } }),
      { status: 200 })
    },
  })
  const actorFor = async (userId: string) => (await prepareActorHumanAuthority(admission, world.contextFor(userId, {
    uoaIdentity: { subject: userId, organizationId: externalOrgId, teamId: externalTeamId,
      tokenVersion: 1, assuranceCredentialId: credentials.get(userId)! },
  }), { fresh: true })).actorContext
  return { ...world, routeKey, environmentId, threadId, sessionId, physicalRootKey,
    teamId, externalTeamId, allowed, actorFor, admission,
    revoke: (userId: string) => prisma.uoaAssuranceCredential.update({ where: { id: credentials.get(userId)! },
      data: { revokedAt: new Date() } }),
    cleanup: async () => {
      await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: [...credentials.values()] } } })
      await world.cleanup()
    },
  }
}
