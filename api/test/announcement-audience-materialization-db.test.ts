import assert from 'node:assert/strict'
import test from 'node:test'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseTeamId,
  type AuthorizedActionContext } from '@nessie/schemas'

import {
  AnnouncementMembershipDeniedError,
  currentAnnouncementAudience,
  listAnnouncementRecipients,
  materializeAnnouncementAlerts,
  persistAnnouncementAudience,
} from '../src/services/announcement-audience.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('announcement audience keeps local IDs distinct from UOA IDs through persistence and materialization', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const authorId = randomUUID()
  const recipientId = randomUUID()
  const otherTeamRecipientId = randomUUID()
  const externalOrgId = `uoa-org-${randomUUID()}`
  const authorSub = `uoa-sub-${randomUUID()}`
  const recipientSub = `uoa-sub-${randomUUID()}`
  const otherTeamSub = `uoa-sub-${randomUUID()}`
  const externalTeamId = `uoa-team-${randomUUID()}`
  const otherExternalTeamId = `uoa-team-${randomUUID()}`
  const authorIdentity = { organizationId: externalOrgId, subject: authorSub,
    teamId: externalTeamId, tokenVersion: 3 }
  const recipientIdentity = { ...authorIdentity, subject: recipientSub }
  const anchorAId = randomUUID()
  const anchorBId = randomUUID()
  const projectAId = randomUUID()
  const projectBId = randomUUID()
  const teamAId = randomUUID()
  const teamBId = randomUUID()
  const channelId = randomUUID()
  const threadId = randomUUID()
  const messageId = randomUUID()
  const actor = (userId: string, teamId: string, identity: typeof authorIdentity): AuthorizedActionContext => ({
    actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId: parseOrganizationId(organizationId), teamId: parseTeamId(teamId) },
    actionContext: { requestId: randomUUID(), teamId: parseTeamId(teamId), uoaIdentity: identity },
  })
  const providerRoster = async (team: { externalOrgId: string; externalTeamId: string }) => ({
    items: team.externalTeamId === externalTeamId
      ? [
          { uoaSub: authorSub, status: 'ACTIVE' },
          { uoaSub: recipientSub, status: 'ACTIVE', displayName: 'Current UOA name' },
        ]
      : [{ uoaSub: otherTeamSub, status: 'ACTIVE' }],
    meta: { hasMore: false, nextCursor: null },
  })
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const settings = {
    authBaseUrl: 'https://uoa.example.test',
    clientSecret: 'test-client-secret',
    configUrl: 'https://nessie.example.test/config',
    kid: 'test-key',
    privateKeyPem: pair.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString(),
    sourceDomain: 'nessie.example.test',
  }
  const deps = {
    resolveEntitlementDeps: {
      settings,
      uoaConfigured: true,
      fetchImpl: (async () => new Response(JSON.stringify({ org: {
        org_id: externalOrgId,
        org_role: 'member',
        teams: [externalTeamId],
        team_roles: { [externalTeamId]: 'member' },
      } }), { status: 200 })) as never,
      resolveHost: (async () => ['8.8.8.8']) as never,
    },
    readTeamMembers: providerRoster,
  }

  try {
    await prisma.organization.create({ data: { id: organizationId, name: null, externalOrgId } })
    await prisma.user.create({ data: { id: authorId, uoaSub: authorSub } })
    await prisma.organizationPrincipal.create({ data: {
      organizationId, userId: authorId, uoaSub: authorSub,
    } })
    await prisma.productAccountLink.create({ data: {
      organizationId, productSlug: 'nessie', status: 'linked', uoaSub: authorSub,
      uoaTokenVersion: 3, activeOrgId: externalOrgId, activeTeamId: externalTeamId, userId: authorId,
    } })
    await prisma.project.createMany({ data: [
      { id: anchorAId, organizationId, name: null },
      { id: anchorBId, organizationId, name: null },
    ] })
    await prisma.team.createMany({ data: [
      { id: teamAId, projectId: anchorAId, externalOrgId, externalTeamId, name: null },
      { id: teamBId, projectId: anchorBId, externalOrgId, externalTeamId: otherExternalTeamId, name: null },
    ] })
    await prisma.project.createMany({ data: [
      { id: projectAId, organizationId, teamId: teamAId, name: 'Product-owned project A' },
      { id: projectBId, organizationId, teamId: teamBId, name: 'Product-owned project B' },
    ] })
    await prisma.channel.create({ data: { id: channelId, organizationId, projectId: projectAId,
      teamId: teamAId, label: 'Announcements', slug: `announcement-${channelId}`, visibility: 'public' } })
    await prisma.thread.create({ data: { id: threadId, channelId, title: 'General' } })

    const channel = await prisma.channel.findUniqueOrThrow({ where: { id: channelId },
      include: { organization: { select: { externalOrgId: true } }, team: { select: { externalTeamId: true } },
        project: { select: { teamId: true, team: { select: { externalTeamId: true } } } } } })
    const authorContext = actor(authorId, teamAId, authorIdentity)
    const recipients = await listAnnouncementRecipients(prisma, channel, authorContext, authorId, deps)
    assert.deepEqual(recipients, [{ recipientUoaSub: recipientSub,
      displayName: 'Current UOA name' }])
    assert.ok(!recipients.some((person) => 'recipientUoaSub' in person
      && person.recipientUoaSub === otherTeamSub))

    const audience = await currentAnnouncementAudience(prisma, authorContext, deps)
    assert.deepEqual(audience.teamIds, [teamAId])
    assert.deepEqual(audience.currentAuthority?.externalTeamIds, [externalTeamId])
    await prisma.message.create({ data: { id: messageId, threadId, userId: authorId,
      role: 'user', content: 'Team A announcement' } })
    await prisma.$transaction((tx) => persistAnnouncementAudience(tx, {
      messageId, organizationId, channelId, threadId, authorUserId: authorId,
      recipients, mentionedUserIds: [],
    }))

    const persistedDelivery = await prisma.announcementDelivery.findFirstOrThrow({ where: { messageId } })
    assert.equal(persistedDelivery.recipientUoaSub, recipientSub)
    assert.equal(persistedDelivery.recipientUserId, null)
    assert.equal(await prisma.userAlert.count({ where: { messageId } }), 0,
      'an unmaterialized UOA subject has a frozen delivery but no copied local alert')
    await prisma.user.create({ data: { id: recipientId, uoaSub: recipientSub } })
    await prisma.organizationPrincipal.create({ data: {
      organizationId, userId: recipientId, uoaSub: recipientSub,
    } })
    await prisma.productAccountLink.create({ data: {
      organizationId, productSlug: 'nessie', status: 'linked', uoaSub: recipientSub,
      uoaTokenVersion: 3, activeOrgId: externalOrgId, activeTeamId: externalTeamId, userId: recipientId,
    } })
    await prisma.user.create({ data: { id: otherTeamRecipientId, uoaSub: otherTeamSub } })
    await prisma.organizationPrincipal.create({ data: {
      organizationId, userId: otherTeamRecipientId, uoaSub: otherTeamSub,
    } })
    const recipientContext = actor(recipientId, teamAId, recipientIdentity)
    await materializeAnnouncementAlerts(prisma, recipientContext, deps)
    const alert = await prisma.userAlert.findFirstOrThrow({ where: { messageId } })
    assert.equal(alert.userId, recipientId)
    assert.equal(alert.isAnnouncement, true)

    await assert.rejects(currentAnnouncementAudience(prisma,
      actor(recipientId, teamBId, { ...recipientIdentity, teamId: otherExternalTeamId }), deps),
    AnnouncementMembershipDeniedError)
    assert.equal(await prisma.userAlert.count({ where: { messageId, userId: otherTeamRecipientId } }), 0)
    const [storedOrg, storedTeams, storedPrincipals] = await Promise.all([
      prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true } }),
      prisma.team.findMany({ where: { id: { in: [teamAId, teamBId] } }, select: { name: true } }),
      prisma.organizationPrincipal.findMany({ where: { organizationId },
        select: { uoaSub: true, user: { select: {
          email: true, displayName: true, avatarUrl: true, uoaSub: true,
        } } } }),
    ])
    assert.equal(storedOrg.name, null)
    assert.deepEqual(storedTeams.map(({ name }) => name), [null, null])
    assert.ok(storedPrincipals.every(({ user }) =>
      user.email === null && user.displayName === null && user.avatarUrl === null))
    assert.ok(storedPrincipals.every(({ uoaSub, user }) => user.uoaSub === uoaSub))
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [authorId, recipientId, otherTeamRecipientId] } } })
    await prisma.$disconnect()
  }
})
