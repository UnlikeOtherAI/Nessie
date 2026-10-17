import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'
import { UoaRosterUnavailableError, type UoaRosterDeps } from '@nessie/team-admin'

import { eligibleCommsAssignees, eligibleCommsResponders } from '../src/services/comms/access.js'
import { loadCommsOverviewTeam } from '../src/services/comms/overview.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('bound Clients assignees use live team people and endpoint grants without local membership copies', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organizationId = randomUUID()
  const externalOrgId = `comms-org-${suffix}`
  const externalTeamId = `comms-team-${suffix}`
  const projectId = randomUUID()
  const teamId = randomUUID()
  const memberId = randomUUID()
  const formerMemberId = randomUUID()
  const ungrantedMemberId = randomUUID()
  const actorSubject = `subject-${memberId}`
  const endpointId = randomUUID()
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const privateKeyPem = pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
  const envKeys = [
    'UOA_BASE_URL', 'UOA_CLIENT_SECRET', 'UOA_CONFIG_JWT_KID', 'UOA_CONFIG_JWT_PRIVATE_KEY_B64',
    'UOA_CONFIG_URL', 'UOA_DOMAIN', 'UOA_JWKS_URL', 'UOA_REDIRECT_URL',
  ] as const
  const priorEnvironment = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]))
  process.env.UOA_BASE_URL = 'https://uoa.example.test'
  process.env.UOA_CLIENT_SECRET = 'comms-bound-assignees-test-secret'
  process.env.UOA_CONFIG_JWT_KID = `comms-bound-${suffix}`
  process.env.UOA_CONFIG_JWT_PRIVATE_KEY_B64 = Buffer.from(privateKeyPem).toString('base64')
  process.env.UOA_CONFIG_URL = 'https://nessie.example.test/config'
  process.env.UOA_DOMAIN = 'nessie.example.test'
  process.env.UOA_JWKS_URL = 'https://nessie.example.test/.well-known/jwks.json'
  process.env.UOA_REDIRECT_URL = 'https://app.example.test/auth/uoa/callback'

  let responseMode: 'current' | 'former-absent' | 'unavailable' = 'current'
  const roster: UoaRosterDeps = {
    uoaConfigured: true,
    resolveHost: async () => ['8.8.8.8'],
    fetchImpl: async (input) => {
      if (responseMode === 'unavailable') throw new Error('UOA is offline')
      const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url)
      assert.match(url.pathname, new RegExp(`/teams/${externalTeamId}/members$`))
      const people = [
        { subject: actorSubject, displayName: 'Current UOA name' },
        { subject: `subject-${ungrantedMemberId}`, displayName: 'Unassigned colleague' },
        ...(responseMode === 'current'
          ? [{ subject: `not-materialized-${suffix}`, displayName: 'New UOA teammate' }]
          : []),
        ...(responseMode === 'current'
          ? [{ subject: `subject-${formerMemberId}`, displayName: 'Former grant holder' }]
          : []),
      ]
      return Response.json({ data: people.map((person) => ({
        ...person, status: 'ACTIVE', teamRole: 'member',
      })), meta: { hasMore: false } })
    },
  }
  try {
    await prisma.organization.create({
      data: { id: organizationId, name: null, externalOrgId },
    })
    const userIds = [memberId, formerMemberId, ungrantedMemberId]
    await prisma.user.createMany({ data: userIds.map((id) => ({
      id, uoaSub: `subject-${id}`,
    })) })
    await prisma.organizationPrincipal.createMany({ data: userIds.map((userId) => ({
      organizationId, userId, uoaSub: `subject-${userId}`,
    })) })
    await prisma.productAccountLink.createMany({ data: userIds.map((userId) => ({
      organizationId, userId, productSlug: 'nessie', status: 'linked',
      uoaSub: `subject-${userId}`, uoaTokenVersion: 1,
      activeOrgId: externalOrgId, activeTeamId: externalTeamId,
    })) })
    await prisma.project.create({ data: { id: projectId, organizationId, name: null } })
    await prisma.team.create({ data: {
      id: teamId, projectId, name: null, externalOrgId, externalTeamId,
    } })
    await prisma.project.update({ where: { id: projectId }, data: { teamId } })
    await prisma.commsEndpoint.create({ data: {
      id: endpointId, organizationId, teamId, provider: 'sms',
      externalAccountId: `account-${suffix}`, label: 'Support', address: '+15555550100',
      status: 'active',
    } })
    await prisma.commsEndpointGrant.createMany({ data: [memberId, formerMemberId].map((userId) => ({
      endpointId, userId, role: 'responder', grantedByUserId: memberId,
    })) })

    const actor: AuthorizedActionContext = {
      actor: { actorType: 'user', actorId: memberId, roles: ['member'] },
      tenant: { organizationId: parseOrganizationId(organizationId), teamId: parseTeamId(teamId) },
      actionContext: { requestId: `comms-bound-${suffix}`, uoaIdentity: {
        organizationId: externalOrgId, subject: actorSubject, teamId: externalTeamId, tokenVersion: 1,
      } },
    }
    assert.deepEqual(await prisma.organizationMember.count({ where: { organizationId } }), 0)
    assert.deepEqual(await prisma.teamMember.count({ where: { teamId } }), 0)

    assert.deepEqual(await eligibleCommsAssignees(prisma, actor, [teamId], roster), [
      { id: memberId, displayName: 'Current UOA name' },
      { id: formerMemberId, displayName: 'Former grant holder' },
      { id: ungrantedMemberId, displayName: 'Unassigned colleague' },
    ])
    assert.deepEqual(await eligibleCommsResponders(prisma, actor, [teamId], [endpointId], roster), [
      { id: memberId, displayName: 'Current UOA name' },
      { id: formerMemberId, displayName: 'Former grant holder' },
    ],
      'the live team roster still intersects with the endpoint grant')

    const overview = await loadCommsOverviewTeam(prisma, actor, {
      actorUserId: memberId,
      endpoints: [{ id: endpointId, teamId }],
      organizationId,
      teamIds: [teamId],
    }, teamId, roster)
    assert.deepEqual(overview.members.find((person) => person.uoaSub === `not-materialized-${suffix}`), {
      userId: null,
      uoaSub: `not-materialized-${suffix}`,
      label: 'New UOA teammate',
      openAssigned: 0,
    }, 'the team overview keeps current UOA people who have not yet signed in')

    responseMode = 'former-absent'
    assert.deepEqual(await eligibleCommsAssignees(prisma, actor, [teamId], roster), [
      { id: memberId, displayName: 'Current UOA name' },
      { id: ungrantedMemberId, displayName: 'Unassigned colleague' },
    ], 'a stable principal with an endpoint grant is excluded when absent from the current team')

    responseMode = 'unavailable'
    await assert.rejects(
      eligibleCommsAssignees(prisma, actor, [teamId], roster),
      UoaRosterUnavailableError,
    )
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [memberId, formerMemberId, ungrantedMemberId] } } })
    await prisma.$disconnect()
    for (const [key, value] of Object.entries(priorEnvironment)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
