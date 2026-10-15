import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { issueSessionToken } from '../src/auth/session.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'
import { loadUserMemberships } from '../src/services/auth.js'
import { loadSelectableTeams } from '../src/services/selectable-teams.js'
import { UoaRosterRejectedError } from '@nessie/team-admin'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { clearUoaTeamDirectoryCache, rememberUoaTeamDirectory } from '../src/services/uoa-directory-cache.js'

test('HTTP admission’s me response follows the current UOA role while the local owner row stays stale', async () => {
  const id = '10000000-0000-4000-8000-000000000001'
  const identity = { subject: 'person', organizationId: 'org-uoa', teamId: 'team-uoa', tokenVersion: 2 }
  rememberUoaTeamDirectory(id, { entries: [], pendingInvites: undefined }, Date.now(), identity)
  const prisma = {
    user: { findUnique: async () => ({ id, email: 'stale@example.test', displayName: 'Stale Person',
      uoaSub: identity.subject, avatarUrl: 'https://stale.example.test/avatar', pronouns: 'stale',
      tokenVersion: 0, preferences: null, superAdmin: false }) },
    organization: { findUnique: async () => ({ externalOrgId: 'org-uoa' }) },
    organizationMember: {
      findUnique: async () => ({ role: 'owner', deactivatedAt: null }),
      findMany: async () => [{ organizationId: id, role: 'owner', organization: { id, name: 'Org' } }],
    },
    projectMember: { findMany: async () => [] }, teamMember: { findMany: async () => [] },
    team: { findFirst: async () => ({ externalTeamId: 'team-uoa', organizationWide: false }), findMany: async () => [] },
    refreshToken: { findFirst: async () => ({ id: 'active' }) },
  } as unknown as PrismaClient
  const secret = 'synthetic-me-authority-secret'
  const token = issueSessionToken({ sub: id, org: id, proj: id, team: id, tv: 0,
    roles: ['owner'], providerId: 'uoa', providerType: 'uoa', uoaIdentity: identity }, secret, 60).token
  let profileFailure: Error | undefined
  const admit = createRequestAdmission({ authSecret: secret, prisma, getAuthorizationToken,
    config: { auth: { autoRedirectToSso: false }, automaticMembership: { enabled: false } } as never,
    isSessionRevokedById: async () => false,
    authorizeUoaRequest: async () => ({ status: 'allowed', role: 'member', externalTeamIds: ['team-uoa'] }),
    readSelfProfile: async (original) => {
      assert.deepEqual(original, identity)
      if (profileFailure) throw profileFailure
      return { id: identity.subject, email: 'current@example.test', name: null,
        pronouns_display: null, pronouns_preset: null, pronouns_custom: null,
        avatar_url: 'https://uoa.example.test/profile/me/avatar',
        avatar_image_url: 'https://uoa.example.test/profile/me/avatar',
        twofa_enabled: false, created_at: '2026-01-01T00:00:00Z' }
    },
  })
  const app = Fastify()
  registerApiErrorHandler(app)
  app.get('/api/auth/me', async (request, reply) => (await admit(request, reply))?.me ?? reply)
  try {
    const response = await app.inject({ url: '/api/auth/me', headers: { authorization: `Bearer ${token}` } })
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().user.roleIds, ['member'])
    assert.equal(response.json().memberships[0].role, 'member')
    assert.equal(response.json().user.email, 'current@example.test')
    assert.equal(response.json().user.displayName, null)
    assert.equal(response.json().user.avatarUrl, undefined)
    assert.equal(response.json().user.pronouns, undefined)
    profileFailure = new Error('unavailable upstream with sensitive context')
    const unavailable = await app.inject({ url: '/api/auth/me', headers: { authorization: `Bearer ${token}` } })
    assert.equal(unavailable.statusCode, 503)
    assert.equal(unavailable.json().error.code, 'UOA_PROFILE_UNAVAILABLE')
    assert.equal(unavailable.body.includes('stale@example.test'), false)
    assert.equal(unavailable.body.includes('sensitive context'), false)
    profileFailure = new UoaRosterRejectedError('revoked upstream person', 403)
    const revoked = await app.inject({ url: '/api/auth/me', headers: { authorization: `Bearer ${token}` } })
    assert.equal(revoked.statusCode, 403)
    assert.equal(revoked.json().error.code, 'UOA_PROFILE_ACCESS_REVOKED')
    profileFailure = undefined
    const recovered = await app.inject({ url: '/api/auth/me', headers: { authorization: `Bearer ${token}` } })
    assert.equal(recovered.statusCode, 200)
    assert.equal(recovered.json().user.displayName, null)
  } finally { await app.close(); clearUoaTeamDirectoryCache() }
})

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('me project metadata is selected-team scoped for an owner who belongs to both teams', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `me-team-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@test.local`, displayName: 'Owner' } })
  try {
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
    const projects = await Promise.all(['Selected project', 'Sibling confidential project'].map((name) =>
      prisma.project.create({ data: { organizationId: org.id, name } })))
    const teams = await Promise.all(projects.map((project) =>
      prisma.team.create({ data: { projectId: project.id, name: 'Team' } })))
    for (let index = 0; index < teams.length; index += 1) {
      await prisma.project.update({ where: { id: projects[index]!.id }, data: { teamId: teams[index]!.id } })
      await prisma.teamMember.create({ data: { teamId: teams[index]!.id, userId: user.id } })
      await prisma.projectMember.create({ data: { projectId: projects[index]!.id, userId: user.id } })
    }
    const memberships = await loadUserMemberships(prisma, user.id, teams[0]!.id)
    assert.deepEqual(memberships.flatMap((membership) => membership.projects.map((project) => project.projectId)),
      [projects[0]!.id])
    assert.equal(JSON.stringify(memberships).includes('Sibling confidential project'), false)
    const directory = await loadSelectableTeams(prisma, { organizationId: org.id, userId: user.id })
    assert.deepEqual(new Set(directory.map((team) => team.teamId)), new Set(teams.map((team) => team.id)))
    assert.equal(JSON.stringify(directory).includes('Sibling confidential project'), false)
    assert.equal(directory.some((team) => Object.hasOwn(team, 'projectId')), false)
  } finally {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
