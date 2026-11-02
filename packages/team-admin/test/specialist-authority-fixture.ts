import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing, toEncryptionKeyRing,
  prepareActorHumanAuthority } from '@nessie/runtime'

const encryption = 'specialist-original-proof-test-only'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }

export async function specialistAuthorityFixture(t: TestContext) {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Product workspace' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: org.externalOrgId,
    externalTeamId: randomUUID(), name: null } })
  const proofIds: string[] = [], queuedKeys: string[] = []
  t.after(async () => {
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: queuedKeys } } })
    await prisma.outcomeJob.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: proofIds } } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const identity = async () => {
    const id = randomUUID(); proofIds.push(id)
    const source = { subject: user.uoaSub!, organizationId: org.externalOrgId!, teamId: team.externalTeamId!,
      tokenVersion: 4, assuranceCredentialId: id }
    await prisma.uoaAssuranceCredential.create({ data: { id, assuranceId: `source-${id}`, subject: source.subject,
      organizationId: source.organizationId, teamId: source.teamId, tokenVersion: 4,
      clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
      ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', `reference-${id}`) } })
    return source
  }
  let locked = false, requests = 0, outage = false
  const makeAdmission = () => createUoaHumanAdmission(prisma, { settings,
    assuranceResolver: createUoaAssuranceResolver(prisma, encryption), resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (url: URL) => {
      assert.equal(locked, false, 'No HTTP under specialist product locks')
      requests++
      if (outage) return new Response('{}', { status: 503 })
      return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
        ok: true, active: true, assurance_id: 'upstream-source', method: 'sso', policy_generation: 1,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        recheck_by: new Date(Date.now() + 60_000).toISOString(),
      } : { org: { org_id: org.externalOrgId, org_role: 'admin', teams: [team.externalTeamId],
        team_roles: { [team.externalTeamId!]: 'admin' } } }), { status: 200 })
    } })
  const admission = makeAdmission()
  const actor = (proof: Awaited<ReturnType<typeof identity>>) => AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id }, tenant: { organizationId: org.id, teamId: team.id },
    actionContext: { requestId: randomUUID(), uoaIdentity: proof } })
  const carried = async (proof: Awaited<ReturnType<typeof identity>>) => {
    const prepared = await prepareActorHumanAuthority(admission, actor(proof))
    assert.ok(prepared.actorContext)
    return prepared.actorContext
  }
  const agents = await prisma.agent.createManyAndReturn({ data: ['Coordinator', 'Specialist'].map(name => ({
    name, organizationId: org.id, teamId: team.id, ownerUserId: user.id, visibility: 'private' })) })
  const tx = async <T>(action: (db: Prisma.TransactionClient) => Promise<T>) => {
    locked = true
    try { return await prisma.$transaction(action) } finally { locked = false }
  }
  return { prisma, org, user, team, project, identity, actor, carried, admission, makeAdmission,
    queuedKeys,
    coordinator: agents[0]!, target: agents[1]!, tx, requests: () => requests,
    outage: (value = true) => { outage = value } }
}
