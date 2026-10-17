import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import type { UoaRosterDeps } from '../src/uoa-org-roster.js'
import { listProjectDirectory } from '../src/project-directory.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ format: 'pem', type: 'pkcs8' }).toString()
const uoaSettings = {
  UOA_DOMAIN: 'nessie.example.test',
  UOA_CONFIG_URL: 'https://nessie.example.test/config',
  UOA_JWKS_URL: 'https://nessie.example.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.example.test/auth/callback',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
  UOA_CONFIG_JWT_KID: 'project-directory-authority-test',
  UOA_CLIENT_SECRET: 'test-only-secret',
}

const withUoaSettings = async (run: () => Promise<void>): Promise<void> => {
  const previous = Object.fromEntries(Object.keys(uoaSettings).map((name) => [name, process.env[name]]))
  Object.assign(process.env, uoaSettings)
  try {
    await run()
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

dbTest('project directory hydrates bound members from the current selected-team roster', async () => {
  await withUoaSettings(async () => {
    const prisma = new PrismaClient()
    const suffix = randomUUID()
    const organizationId = randomUUID()
    const anchorProjectId = randomUUID()
    const teamId = randomUUID()
    const projectId = randomUUID()
    const viewerId = randomUUID()
    const formerMemberId = randomUUID()
    const viewerSubject = `viewer-${suffix}`
    const formerSubject = `former-${suffix}`
    const externalOrgId = `uoa-org-${suffix}`
    const externalTeamId = `uoa-team-${suffix}`
    const identity: UoaSessionIdentity = {
      organizationId: externalOrgId,
      subject: viewerSubject,
      teamId: externalTeamId,
      tokenVersion: 9,
    }
    try {
      await prisma.organization.create({ data: { id: organizationId, externalOrgId, name: null } })
      await prisma.user.createMany({ data: [
        { id: viewerId, uoaSub: viewerSubject },
        { id: formerMemberId, uoaSub: formerSubject },
      ] })
      await prisma.organizationPrincipal.createMany({ data: [
        { organizationId, userId: viewerId, uoaSub: viewerSubject },
        { organizationId, userId: formerMemberId, uoaSub: formerSubject },
      ] })
      await prisma.project.create({ data: { id: anchorProjectId, organizationId, name: null } })
      await prisma.team.create({ data: {
        id: teamId, projectId: anchorProjectId, externalOrgId, externalTeamId, name: null,
      } })
      await prisma.project.update({ where: { id: anchorProjectId }, data: { teamId } })
      await prisma.project.create({ data: {
        id: projectId, organizationId, teamId, name: 'Product project', visibility: 'protected',
      } })
      await prisma.projectMember.createMany({ data: [
        { projectId, userId: viewerId, role: 'owner' },
        { projectId, userId: formerMemberId, role: 'member' },
      ] })
      await prisma.productAccountLink.create({ data: {
        organizationId, userId: viewerId, productSlug: 'nessie', status: 'linked',
        activeOrgId: externalOrgId, activeTeamId: externalTeamId,
        uoaSub: viewerSubject, uoaTokenVersion: identity.tokenVersion,
      } })

      const rosterDeps: UoaRosterDeps = {
        uoaConfigured: true,
        resolveHost: async () => ['8.8.8.8'],
        fetchImpl: async () => new Response(JSON.stringify({ data: [{
          subject: viewerSubject,
          status: 'ACTIVE',
          displayName: 'Current UOA name',
          email: 'current@example.test',
          identity: { displayName: 'Current UOA name', avatarImageUrl: 'https://uoa.example.test/avatar' },
        }] }), { status: 200 }),
      }
      const directory = await listProjectDirectory(prisma, {
        isOrganizationAdmin: false,
        organizationId,
        teamId,
        userId: viewerId,
        uoaIdentity: identity,
      }, {}, rosterDeps)

      assert.deepEqual(directory.find((entry) => entry.id === projectId)?.members, [{
        avatarAttachmentId: null,
        avatarUrl: 'https://uoa.example.test/avatar',
        displayName: 'Current UOA name',
        userId: viewerId,
      }])
      assert.equal(await prisma.organizationMember.count({ where: { organizationId } }), 0)
      assert.equal(await prisma.teamMember.count({ where: { teamId } }), 0)
      const storedViewer = await prisma.user.findUniqueOrThrow({ where: { id: viewerId } })
      assert.equal(storedViewer.displayName, null)
    } finally {
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: [viewerId, formerMemberId] } } })
      await prisma.$disconnect()
    }
  })
})
