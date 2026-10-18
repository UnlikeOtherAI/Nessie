import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { AT_REST_SECRET_PURPOSE, captureHumanAuthorityReference, createUoaAssuranceResolver,
  createUoaHumanAdmission, encryptWithKeyRing, sealSecret, toEncryptionKeyRing } from '@nessie/runtime'

const encryption = 'board-source-original-authority-fixture'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'fixture', clientSecret: 'fixture', privateKeyPem }

export const seedBoardSourceAuthority = async (organizationRole: 'admin' | 'member' = 'admin') => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Board source fixture' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: org.externalOrgId,
    externalTeamId: randomUUID(), name: null } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const identity = { subject: user.uoaSub!, organizationId: org.externalOrgId!, teamId: team.externalTeamId!,
    tokenVersion: 4, assuranceCredentialId: randomUUID() }
  const proofIds: string[] = []
  const addProof = async (id = randomUUID()) => {
    await prisma.uoaAssuranceCredential.create({ data: { id, assuranceId: randomUUID(), subject: identity.subject,
      organizationId: identity.organizationId, teamId: identity.teamId, tokenVersion: identity.tokenVersion,
      clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
      ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', 'confidential-reference') } })
    proofIds.push(id)
    return id
  }
  await addProof(identity.assuranceCredentialId)
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID(),
      uoaIdentity: identity } })
  const remoteTeams = new Set([identity.teamId])
  let requests = 0, unavailable = false, now = Date.now()
  const humanAuthority = createUoaHumanAdmission(prisma, { settings,
    assuranceResolver: createUoaAssuranceResolver(prisma, encryption), resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (url: URL) => {
      requests += 1
      if (unavailable) return new Response('{}', { status: 503 })
      return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
        ok: true, active: true, assurance_id: 'fixture', method: 'sso', policy_generation: 1,
        expires_at: new Date(now + 600_000).toISOString(), recheck_by: new Date(now + 60_000).toISOString(),
      } : { org: { org_id: identity.organizationId, org_role: organizationRole, teams: [...remoteTeams],
        team_roles: Object.fromEntries([...remoteTeams].map(id => [id, 'member'])) } }), { status: 200 })
    } }, () => now)
  const addTeam = async () => {
    const home = await prisma.project.create({ data: { organizationId: org.id, name: 'Independent product team' } })
    const selected = await prisma.team.create({ data: { projectId: home.id, name: null,
      externalOrgId: org.externalOrgId, externalTeamId: randomUUID() } })
    await prisma.project.update({ where: { id: home.id }, data: { teamId: selected.id } })
    const selectedIdentity = { ...identity, teamId: selected.externalTeamId!, assuranceCredentialId: randomUUID() }
    await prisma.uoaAssuranceCredential.create({ data: { id: selectedIdentity.assuranceCredentialId,
      assuranceId: randomUUID(), subject: selectedIdentity.subject, organizationId: selectedIdentity.organizationId,
      teamId: selectedIdentity.teamId, tokenVersion: selectedIdentity.tokenVersion, clientDomain: settings.sourceDomain,
      expiresAt: new Date(Date.now() + 600_000),
      ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', 'independent-team-proof') } })
    proofIds.push(selectedIdentity.assuranceCredentialId)
    remoteTeams.add(selectedIdentity.teamId)
    return { team: selected, actor: AuthorizedActionContextSchema.parse({ actor: actor.actor,
      tenant: { organizationId: org.id, teamId: selected.id },
      actionContext: { requestId: randomUUID(), uoaIdentity: selectedIdentity } }) }
  }
  const rosterTransport = { resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async () => {
      requests += 1
      return new Response(JSON.stringify({ data: [{ subject: identity.subject, orgRole: organizationRole,
        role: 'member', teamRole: 'member', status: 'ACTIVE', identity: {} }], meta: { hasMore: false } }))
    } }
  const rosterEnvironment = { UOA_BASE_URL: settings.authBaseUrl, UOA_DOMAIN: settings.sourceDomain,
    UOA_CONFIG_URL: settings.configUrl, UOA_JWKS_URL: 'https://nessie.test/jwks',
    UOA_REDIRECT_URL: 'https://nessie.test/callback', UOA_CONFIG_JWT_KID: settings.kid,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'), UOA_CLIENT_SECRET: 'fixture' }
  const connection = await prisma.boardSourceConnection.create({ data: { organizationId: org.id,
    selectedTeamId: team.id, ownerUserId: user.id, provider: 'linear', externalAccountId: randomUUID() } })
  const addEpoch = () => prisma.boardSourceAuthorityEpoch.create({ data: {
    connectionId: connection.id, organizationId: org.id, teamId: team.id, ownerUserId: user.id,
    authorizerOrigin: captureHumanAuthorityReference(actor), keyVersion: 'legacy',
    accessTokenCiphertext: sealSecret(encryption, 'provider-secret', AT_REST_SECRET_PURPOSE.boardSourceCredential),
  } })
  const epoch = await addEpoch()
  await prisma.boardSourceConnection.update({ where: { id: connection.id },
    data: { currentAuthorityEpochId: epoch.id } })
  return { prisma, org, user, project, team, actor, identity, connection, epoch, humanAuthority, encryption,
    addEpoch, addProof, addTeam,
    rosterTransport, rosterEnvironment, requests: () => requests, unavailable: () => { unavailable = true },
      advance: () => { now += 61_000 },
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: proofIds } } })
      await prisma.user.delete({ where: { id: user.id } })
      await prisma.$disconnect()
    } }
}
