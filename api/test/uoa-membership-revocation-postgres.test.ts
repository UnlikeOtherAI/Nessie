import assert from 'node:assert/strict'
import { randomUUID, generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'
import { loadUserMemberships } from '../src/services/auth.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
Object.assign(process.env, { UOA_BASE_URL: 'https://uoa.test', UOA_DOMAIN: 'nessie.test',
  UOA_CONFIG_URL: 'https://nessie.test/config', UOA_CLIENT_SECRET: 'fixture', UOA_CONFIG_JWT_KID: 'fixture',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'),
  UOA_JWKS_URL: 'https://nessie.test/jwks', UOA_REDIRECT_URL: 'https://nessie.test/callback' })

dbTest('UOA revocation refuses live admission without deleting product grants or trusting legacy membership', async () => {
  const prisma = new PrismaClient()
  const subject = randomUUID()
  const externalOrgId = randomUUID()
  const externalTeamId = randomUUID()
  const organization = await prisma.organization.create({ data: { externalOrgId, name: null } })
  const user = await prisma.user.create({ data: { uoaSub: subject, email: null, displayName: null } })
  try {
    const project = await prisma.project.create({ data: { organizationId: organization.id,
      name: 'Product research' } })
    const team = await prisma.team.create({ data: { projectId: project.id,
      externalOrgId, externalTeamId, name: null } })
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'owner' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'owner' } })
    const grant = await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'admin' } })
    const identity = { subject, organizationId: externalOrgId, teamId: externalTeamId, tokenVersion: 1 }
    let status = 200
    const deps = { resolveHost: async () => ['93.184.216.34'], fetchImpl: async () => new Response(JSON.stringify(
      status === 200 ? { org: { org_id: externalOrgId, org_role: 'member', teams: [externalTeamId],
        team_roles: { [externalTeamId]: 'member' } } } : {}), { status }) }
    assert.equal((await authorizeUoaRequest(externalOrgId, identity, deps)).status, 'allowed')
    status = 403
    assert.equal((await authorizeUoaRequest(externalOrgId, identity, deps)).status, 'forbidden')
    status = 503
    assert.equal((await authorizeUoaRequest(externalOrgId, identity, deps)).status, 'unavailable')
    assert.deepEqual(await loadUserMemberships(prisma, user.id), [])
    assert.equal((await prisma.projectMember.findUniqueOrThrow({ where: { id: grant.id } })).role, 'admin')
    assert.equal(await prisma.teamMember.count({ where: { teamId: team.id, userId: user.id } }), 1)
  } finally {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
