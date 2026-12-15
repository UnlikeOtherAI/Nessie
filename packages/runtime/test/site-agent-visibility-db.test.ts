import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { listVisibleAgentIdsForUser, visibleKnowledgeSpaceWhere } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { isAgentAccessibleToActor, isAgentVisibleToUser } from '../src/agent-access.js'
import { resolveDisclosureViewer } from '../src/disclosure-access.js'
import { viewerSatisfiesBasis } from '../src/disclosure-predicate.js'
import type { LiveEntitlements } from '../src/uoa-live-entitlements.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('installation agents remain outside ordinary owner, admin and member audiences', async (t) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const users = (['owner', 'admin', 'member'] as const).map((role) => ({ id: randomUUID(), role }))
  t.after(async () => {
    try {
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
    } finally { await prisma.$disconnect() }
  })
  await prisma.organization.create({ data: { id: organizationId, name: `site visibility ${organizationId}` } })
  for (const user of users) {
    await prisma.user.create({ data: { id: user.id, email: `${user.id}@example.test`, displayName: user.role } })
    await prisma.organizationMember.create({ data: { organizationId, userId: user.id, role: user.role } })
  }
  const project = await prisma.project.create({ data: { name: 'Site visibility', organizationId } })
  const team = await prisma.team.create({ data: { name: 'Site visibility', projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  for (const user of users) {
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id } })
  }
  const channel = await prisma.channel.create({ data: { organizationId, projectId: project.id,
    teamId: team.id, label: 'Public fixture', slug: randomUUID(), type: 'standard', visibility: 'public' } })
  const ordinaryId = randomUUID()
  const installationIds = [randomUUID(), randomUUID()]
  const allAgentIds = [ordinaryId, ...installationIds]
  for (const [index, id] of allAgentIds.entries()) {
    await prisma.agent.create({ data: { id, name: `Visibility agent ${index}`, organizationId,
      teamId: team.id, ownerUserId: users[0]!.id, visibility: index === 2 ? 'private' : 'team' } })
    // Team-visible agents can have a legacy public binding. Private agents cannot;
    // the private fixture stays unbound and is otherwise visible through live stewardship.
    if (index !== 2) await prisma.agentBinding.create({ data: { agentId: id, channelId: channel.id } })
    await prisma.knowledgeSpace.create({ data: { name: `Agent home ${index}`, organizationId,
      projectId: project.id, teamId: team.id, ownerAgentId: id, createdBy: users[0]!.id,
      visibility: 'private' } })
    if (index) {
      assert.equal(await isAgentVisibleToUser(prisma, { organizationId, teamId: team.id,
        userId: users[0]!.id, agentId: id }), true, 'the fixture is visible before installation ownership attaches')
      await prisma.siteAgentInstallation.create({ data: { organizationId, teamId: team.id,
        agentId: id, name: `Site ${index}`, frontendOrigin: `https://site-${index}.example.test` } })
    }
  }
  for (const user of users) {
    const scope = { organizationId, teamId: team.id, userId: user.id }
    const actor: AuthorizedActionContext = { actor: { actorId: user.id, actorType: 'user', roles: [user.role] },
      tenant: { organizationId, teamId: team.id }, actionContext: { requestId: randomUUID() } }
    const proofs: LiveEntitlements[] = [
      { kind: 'local', organizationId, userId: user.id },
      { kind: 'uoa', organizationId, userId: user.id, organizationRole: user.role,
        teamIds: [team.id], teamRoles: { [team.id]: user.role } },
    ]
    for (const proof of proofs) {
      const readScope = { ...scope, uoaMembershipVerified: proof.kind === 'uoa' }
      assert.deepEqual(await listVisibleAgentIdsForUser(prisma, readScope), [ordinaryId])
      assert.equal(await isAgentVisibleToUser(prisma, { ...readScope, agentId: ordinaryId }), true)
      assert.equal(await isAgentAccessibleToActor(prisma, actor, ordinaryId, proof), true)
      const viewer = await resolveDisclosureViewer(prisma, organizationId, user.id,
        { teamId: team.id, liveEntitlements: proof })
      assert.equal(viewerSatisfiesBasis([{ scopeType: 'agent', scopeId: ordinaryId }], viewer), true)
      const homes = await prisma.knowledgeSpace.findMany({ where: visibleKnowledgeSpaceWhere(readScope),
        select: { ownerAgentId: true } })
      assert.deepEqual(homes.map((home) => home.ownerAgentId), [ordinaryId],
        'a private agent home derives its audience from its ordinary agent, not stored space visibility')
      for (const agentId of installationIds) {
        assert.equal(await isAgentVisibleToUser(prisma, { ...readScope, agentId }), false)
        assert.equal(await isAgentAccessibleToActor(prisma, actor, agentId, proof), false)
        assert.equal(viewerSatisfiesBasis([{ scopeType: 'agent', scopeId: agentId }], viewer), false)
      }
    }
  }
  const optedInId = installationIds[0]!
  await prisma.siteAgentInstallation.update({ where: { agentId: optedInId }, data: { conversationEnabled: true } })
  for (const user of users) {
    const scope = { organizationId, teamId: team.id, userId: user.id }
    assert.equal(await isAgentVisibleToUser(prisma, { ...scope, agentId: optedInId }), true,
      'explicit opt-in gives the existing agent its ordinary team audience')
    assert.equal(await isAgentVisibleToUser(prisma, { ...scope, agentId: installationIds[1]! }), false,
      'another installation remains hidden')
    assert.equal(await isAgentVisibleToUser(prisma, { ...scope, teamId: randomUUID(), agentId: optedInId }), false,
      'opt-in never widens the selected team boundary')
  }
  await prisma.siteAgentInstallation.update({ where: { agentId: optedInId }, data: { conversationEnabled: false } })
  await prisma.siteAgentInstallation.updateMany({ where: { agentId: { in: installationIds } },
    data: { state: 'deleted', deletedAt: new Date() } })
  assert.deepEqual(await listVisibleAgentIdsForUser(prisma,
    { organizationId, teamId: team.id, userId: users[0]!.id }), [ordinaryId],
  'soft-deleting an installation must not publish its still-linked agent')
})
