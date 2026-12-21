import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import {
  addPersonalAssistantPresence,
  createLivePersonDisplayResolver,
  getChannelIfMember,
  isAgentAccessibleToActor,
  removePersonalAssistantPresence,
} from '@nessie/team-admin'

import { listChannelsForUser } from '../src/services/channels.js'
import { ensurePersonalAssistantAgent, ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'
import { setOrganizationMemberDeactivated } from '../src/services/local-organization-membership.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * PA presence is a database invariant, not merely a route convention. This
 * exercises the partial key, channel-member FK cascade, and deactivation path
 * against Postgres rather than a Prisma fake.
 */
dbTest('a shared channel keeps one PA presence per live member and removes it on leave or deactivation', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const firstUserId = randomUUID()
  const secondUserId = randomUUID()
  const managerUserId = randomUUID()
  // An organisation member who is not in the channel.
  const outsiderUserId = randomUUID()

  try {
    await prisma.organization.create({
      data: { id: organizationId, name: `pa-presence-${organizationId}` },
    })
    await prisma.user.createMany({
      data: [
        { id: firstUserId, email: `${firstUserId}@test.local`, displayName: 'First' },
        { id: secondUserId, email: `${secondUserId}@test.local`, displayName: 'Second' },
        { id: managerUserId, email: `${managerUserId}@test.local`, displayName: 'Manager' },
        { id: outsiderUserId, email: `${outsiderUserId}@test.local`, displayName: 'Outsider' },
      ],
    })
    await prisma.organizationMember.createMany({
      data: [
        { organizationId, role: 'member', userId: firstUserId },
        { organizationId, role: 'member', userId: secondUserId },
        { organizationId, role: 'owner', userId: managerUserId },
        { organizationId, role: 'member', userId: outsiderUserId },
      ],
    })
    const project = await prisma.project.create({
      data: { channelRoot: true, name: `PA presence ${organizationId}`, organizationId },
    })
    const team = await prisma.team.create({
      data: { name: `PA presence ${organizationId}`, projectId: project.id },
    })
    const channel = await prisma.channel.create({
      data: {
        label: 'shared-pa-presence',
        organizationId,
        projectId: project.id,
        slug: `shared-pa-presence-${organizationId}`,
        teamId: team.id,
        members: { createMany: { data: [firstUserId, secondUserId, managerUserId].map(userId => ({ userId })) } },
      },
    })
    const agentId = await ensurePersonalAssistantAgent(prisma, organizationId)

    // The HTTP placement gate accepts null for an ordinary channel.
    assert.equal((await getChannelIfMember(
      prisma, firstUserId, organizationId, channel.id, team.id,
    ))?.systemChannelType, null)

    assert.equal((await addPersonalAssistantPresence(prisma, {
      channelId: channel.id,
      organizationId,
      teamId: team.id,
      userId: firstUserId,
    })).kind, 'created')
    assert.equal((await addPersonalAssistantPresence(prisma, {
      channelId: channel.id,
      organizationId,
      teamId: team.id,
      userId: secondUserId,
    })).kind, 'created')
    // The partial presence key makes joining idempotent without collapsing the
    // other member's presence onto the singleton PA agent.
    assert.equal((await addPersonalAssistantPresence(prisma, {
      channelId: channel.id,
      organizationId,
      teamId: team.id,
      userId: firstUserId,
    })).kind, 'created')
    assert.equal(await prisma.agentBinding.count({
      where: {
        agentId,
        channelId: channel.id,
        principalUserId: { not: null },
      },
    }), 2)

    // Somebody outside the channel cannot remove a PA presence from it. Every
    // member of the channel has equal rights in it (`canModifyChannel`), so a
    // fellow member can, and so can an organisation owner.
    assert.equal((await removePersonalAssistantPresence(prisma, {
      actorUserId: outsiderUserId,
      channelId: channel.id,
      organizationId,
      teamId: team.id,
      principalUserId: secondUserId,
    })).kind, 'forbidden')
    assert.equal((await removePersonalAssistantPresence(prisma, {
      actorUserId: firstUserId,
      channelId: channel.id,
      organizationId,
      teamId: team.id,
      principalUserId: secondUserId,
    })).kind, 'deleted')
    assert.equal((await addPersonalAssistantPresence(prisma, {
      channelId: channel.id,
      organizationId,
      teamId: team.id,
      userId: secondUserId,
    })).kind, 'created')
    assert.equal((await removePersonalAssistantPresence(prisma, {
      actorUserId: managerUserId,
      channelId: channel.id,
      organizationId,
      teamId: team.id,
      principalUserId: secondUserId,
    })).kind, 'deleted')
    assert.equal((await addPersonalAssistantPresence(prisma, {
      channelId: channel.id,
      organizationId,
      teamId: team.id,
      userId: secondUserId,
    })).kind, 'created')

    // This is the FK lifecycle floor: any channel-member deletion removes the
    // matching PA binding even if it bypasses the HTTP leave route.
    await prisma.channelMember.delete({
      where: { channelId_userId: { channelId: channel.id, userId: firstUserId } },
    })
    assert.equal(await prisma.agentBinding.count({
      where: { agentId, channelId: channel.id, principalUserId: firstUserId },
    }), 0)

    await prisma.channelMember.create({ data: { channelId: channel.id, userId: firstUserId } })
    await addPersonalAssistantPresence(prisma, {
      channelId: channel.id,
      organizationId,
      teamId: team.id,
      userId: firstUserId,
    })
    await setOrganizationMemberDeactivated(prisma, {
      actorUserId: managerUserId,
      deactivated: true,
      organizationId,
      requestId: `deactivate-${organizationId}`,
      userId: firstUserId,
    })
    assert.equal(await prisma.agentBinding.count({
      where: { agentId, channelId: channel.id, principalUserId: firstUserId },
    }), 0)
    assert.equal(await prisma.agentBinding.count({
      where: { agentId, channelId: channel.id, principalUserId: secondUserId },
    }), 1)
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({
      where: { id: { in: [firstUserId, secondUserId, managerUserId, outsiderUserId] } },
    })
    await prisma.$disconnect()
  }
})

dbTest('a PA presence is a viewer-relative participant projection, never an agent detail', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const ownerUserId = randomUUID()
  const peerUserId = randomUUID()

  try {
    await prisma.organization.create({ data: { id: organizationId, name: `pa-ui-${organizationId}` } })
    await prisma.user.createMany({
      data: [
        { id: ownerUserId, email: `${ownerUserId}@test.local`, displayName: 'Owner' },
        { id: peerUserId, email: `${peerUserId}@test.local`, displayName: 'Peer' },
      ],
    })
    await prisma.organizationMember.createMany({
      data: [
        { organizationId, role: 'member', userId: ownerUserId },
        { organizationId, role: 'member', userId: peerUserId },
      ],
    })
    const project = await prisma.project.create({ data: { name: `pa-ui-${organizationId}`, organizationId } })
    const team = await prisma.team.create({ data: { name: `pa-ui-${organizationId}`, projectId: project.id } })
    await prisma.teamMember.createMany({ data: [ownerUserId, peerUserId].map(userId => ({
      teamId: team.id, userId, role: 'member',
    })) })
    const channel = await prisma.channel.create({
      data: {
        label: 'pa-ui',
        organizationId,
        projectId: project.id,
        slug: `pa-ui-${organizationId}`,
        teamId: team.id,
      },
    })
    await prisma.channelMember.createMany({
      data: [
        { channelId: channel.id, userId: ownerUserId },
        { channelId: channel.id, userId: peerUserId },
      ],
    })
    const assistant = await ensurePersonalAssistantBootstrap(prisma, {
      organizationId,
      teamId: team.id,
      userId: ownerUserId,
    })
    await addPersonalAssistantPresence(prisma, {
      channelId: channel.id, organizationId, teamId: team.id, userId: ownerUserId,
    })
    await addPersonalAssistantPresence(prisma, {
      channelId: channel.id, organizationId, teamId: team.id, userId: peerUserId,
    })

    const ownerChannel = (await listChannelsForUser(prisma, ownerUserId, organizationId, { selectedTeamId: team.id },
      false, { personDisplays: createLivePersonDisplayResolver() })).find(
      (entry) => entry.id === channel.id,
    )
    const peerChannel = (await listChannelsForUser(prisma, peerUserId, organizationId, { selectedTeamId: team.id },
      false, { personDisplays: createLivePersonDisplayResolver() })).find(
      (entry) => entry.id === channel.id,
    )
    assert.ok(ownerChannel)
    assert.ok(peerChannel)
    assert.deepEqual(
      ownerChannel.personalAssistantPresences?.map(({ displayName, mentionName, principalUserId }) => ({
        displayName,
        mentionName,
        principalUserId,
      })),
      [
        { displayName: 'Personal Assistant', mentionName: 'Owner – PA', principalUserId: ownerUserId },
        { displayName: 'Peer – PA', mentionName: 'Peer – PA', principalUserId: peerUserId },
      ],
    )
    assert.equal(
      peerChannel.personalAssistantPresences?.find((presence) => presence.principalUserId === peerUserId)?.displayName,
      'Personal Assistant',
    )
    assert.equal(
      peerChannel.personalAssistantPresences?.find((presence) => presence.principalUserId === ownerUserId)?.displayName,
      'Owner – PA',
    )

    // Every /api/v1/agents/:id detail route maps this gate to AGENT_NOT_FOUND
    // (404), keeping the singleton's AgentRecord out of a channel peer's UI.
    const peerContext = {
      actionContext: { requestId: `pa-ui-${organizationId}` },
      actor: { actorId: peerUserId, actorType: 'user' as const, roles: ['member'] },
      tenant: { organizationId },
    }
    assert.equal(await isAgentAccessibleToActor(prisma, peerContext, assistant.agentId), false)
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [ownerUserId, peerUserId] } } })
    await prisma.$disconnect()
  }
})

/** A company-managed organisation has no local member rows; the placing request's proof stands in for one. */
dbTest('a company member puts their assistant in a room on their own proof only', async (t) => {
  const prisma = new PrismaClient()
  const run = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `pa-company-${run}`, externalOrgId: `org-${run}` } })
  const organizationId = organization.id
  const people = await Promise.all(['placer', 'colleague'].map((name) => prisma.user.create({
    data: { email: `${name}-${run}@test.local`, displayName: name, uoaSub: `${name}-${run}` },
  })))
  const [placer, colleague] = [people[0]!, people[1]!]
  t.after(async () => {
    try {
      await prisma.channel.deleteMany({ where: { organizationId } })
      await prisma.agent.deleteMany({ where: { organizationId } })
      await prisma.organization.delete({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: people.map((person) => person.id) } } })
    } finally { await prisma.$disconnect() }
  })
  const project = await prisma.project.create({ data: { name: 'Harbour', organizationId } })
  const team = await prisma.team.create({ data: { name: 'Team', projectId: project.id } })
  const channel = await prisma.channel.create({ data: {
    label: 'general', organizationId, projectId: project.id, slug: `general-${run}`, teamId: team.id,
    members: { createMany: { data: people.map((person) => ({ userId: person.id })) } },
  } })
  const agentId = await ensurePersonalAssistantAgent(prisma, organizationId)
  const proof = (person: typeof placer, externalOrgId = `org-${run}`) => ({
    actor: { actorType: 'user', actorId: person.id }, tenant: { organizationId, teamId: team.id },
    actionContext: { requestId: 'place', uoaIdentity: { subject: person.uoaSub, organizationId: externalOrgId } },
  })
  const place = (placementAuthorizer: Prisma.InputJsonValue | typeof Prisma.DbNull) => prisma.agentBinding.create({
    data: { agentId, channelId: channel.id, principalUserId: placer.id, placementAuthorizer },
  })
  const refused = /require a live channel-organization member/
  await assert.rejects(place(Prisma.DbNull), refused, 'nobody confirmed this person')
  await assert.rejects(place(proof(colleague)), refused, 'a colleague confirmed somebody else')
  await assert.rejects(place(proof(placer, 'another-company')), refused, 'confirmed by another company')
  assert.equal((await place(proof(placer))).principalUserId, placer.id)
})
