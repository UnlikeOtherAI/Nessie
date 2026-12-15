import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { isMcpRegistryRowExposed, loadMcpRunScopeContext } from '../src/mcp-tool-access.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('actual memberships in two teams admit only the selected team\'s connector scopes', async () => {
  const p = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  try {
    await p.organization.create({ data: { id: organizationId, name: `mcp-teams-${organizationId}` } })
    await p.user.create({ data: { id: userId, displayName: 'Fixture member', email: `${userId}@test.local` } })
    await p.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
    const places = []
    for (const label of ['selected', 'sibling']) {
      const project = await p.project.create({ data: { name: label, organizationId } })
      const team = await p.team.create({ data: { name: label, projectId: project.id } })
      await p.project.update({ where: { id: project.id }, data: { teamId: team.id } })
      const channel = await p.channel.create({ data: { organizationId, projectId: project.id,
        teamId: team.id, label, slug: `${label}-${randomUUID()}` } })
      await p.teamMember.create({ data: { teamId: team.id, userId } })
      await p.projectMember.create({ data: { projectId: project.id, userId } })
      await p.channelMember.create({ data: { channelId: channel.id, userId } })
      places.push({ teamId: team.id, projectId: project.id, channelId: channel.id })
    }
    const [selected, sibling] = places
    assert.ok(selected && sibling)
    const scope = await loadMcpRunScopeContext(p, {
      actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
      tenant: { organizationId, teamId: selected.teamId, projectId: selected.projectId },
      actionContext: { effectiveUserId: userId },
    } as unknown as AuthorizedActionContext, {
      agentKind: 'shared', channelId: selected.channelId, selectedTeamId: selected.teamId,
    })
    assert.deepEqual(scope.accessibleTeamIds, [selected.teamId])
    assert.deepEqual(scope.accessibleProjectIds, [selected.projectId])
    assert.deepEqual(scope.accessibleChannelIds, [selected.channelId])
    const exposed = (scopeType: string, scopeId: string) => isMcpRegistryRowExposed(null, 'row',
      { scopeType, scopeId }, scope, {}, [], 'agent', 'fingerprint')
    for (const place of [selected, sibling]) {
      const expected = place === selected
      assert.equal(exposed('team', place.teamId), expected)
      assert.equal(exposed('project', place.projectId), expected)
      assert.equal(exposed('channel', place.channelId), expected)
    }
    assert.equal(exposed('user', userId), true, 'personal connection retains the requester boundary')
    const unattended = async (channelId: string, projectId: string) => loadMcpRunScopeContext(p, {
      actor: { actorType: 'agent', actorId: randomUUID(), roles: [] },
      tenant: { organizationId, teamId: selected.teamId, projectId },
      actionContext: {},
    } as unknown as AuthorizedActionContext, { agentKind: 'shared', channelId, selectedTeamId: selected.teamId })
    const ownRoom = await unattended(selected.channelId, sibling.projectId)
    assert.deepEqual(ownRoom.accessibleTeamIds, [selected.teamId])
    assert.deepEqual(ownRoom.accessibleChannelIds, [selected.channelId])
    assert.deepEqual(ownRoom.accessibleProjectIds, [], 'ambient sibling project is not a bound scope')
    const wrongRoom = await unattended(sibling.channelId, sibling.projectId)
    assert.deepEqual(wrongRoom.accessibleTeamIds, [])
    assert.deepEqual(wrongRoom.accessibleChannelIds, [])
    assert.deepEqual(wrongRoom.accessibleProjectIds, [])
    const ownProject = await unattended(selected.channelId, selected.projectId)
    assert.deepEqual(ownProject.accessibleProjectIds, [selected.projectId])
  } finally {
    await p.organization.deleteMany({ where: { id: organizationId } })
    await p.user.deleteMany({ where: { id: userId } })
    await p.$disconnect()
  }
})
