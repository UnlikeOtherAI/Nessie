import assert from 'node:assert/strict'
import test from 'node:test'
import { loadMcpRunScopeContext } from '@nessie/mcp-manage'
import { parseOrganizationId, parseProjectId } from '@nessie/schemas'
import {
  prepareDeepCrmTestActor as actorContext, CHANNEL, fakeDeepCrmDb, OTHER_CHANNEL, OTHER_PROJECT,
  OTHER_TEAM, PROJECT, TEAM,
} from './deepcrm.test-support.js'

test('DeepCRM fixture memberships honor the selected team even when the person belongs to both', async () => {
  const { prisma } = fakeDeepCrmDb([])
  const scopes = [[TEAM, PROJECT, CHANNEL], [OTHER_TEAM, OTHER_PROJECT, OTHER_CHANNEL]] as const
  for (const [teamId, projectId, channelId] of scopes) {
    const scope = await loadMcpRunScopeContext(prisma, await actorContext({ actor: 'user' }, teamId), {
      agentKind: 'shared', selectedTeamId: teamId, channelId,
    })
    assert.deepEqual(scope.accessibleTeamIds, [teamId])
    assert.deepEqual(scope.accessibleProjectIds, [projectId])
    assert.deepEqual(scope.accessibleChannelIds, [channelId])
  }
})

test('DeepCRM fixture unattended scope accepts owned resources and refuses sibling or foreign ownership', async () => {
  const { prisma } = fakeDeepCrmDb([])
  const actor = await actorContext({ actor: 'agent', identity: null })
  const scopedActor = { ...actor, tenant: { ...actor.tenant, projectId: parseProjectId(PROJECT) } }
  const runtime = { agentKind: 'shared' as const, selectedTeamId: TEAM, channelId: CHANNEL }
  const valid = await loadMcpRunScopeContext(prisma, scopedActor, runtime)
  assert.deepEqual(valid.accessibleTeamIds, [TEAM])
  assert.deepEqual(valid.accessibleProjectIds, [PROJECT])
  assert.deepEqual(valid.accessibleChannelIds, [CHANNEL])

  const siblingProject = await loadMcpRunScopeContext(prisma,
    { ...scopedActor, tenant: { ...scopedActor.tenant, projectId: parseProjectId(OTHER_PROJECT) } }, runtime)
  assert.deepEqual(siblingProject.accessibleProjectIds, [])
  assert.deepEqual(siblingProject.accessibleChannelIds, [CHANNEL])

  const siblingRoom = await loadMcpRunScopeContext(prisma, scopedActor, { ...runtime, channelId: OTHER_CHANNEL })
  assert.deepEqual(siblingRoom.accessibleTeamIds, [])
  assert.deepEqual(siblingRoom.accessibleProjectIds, [])
  assert.deepEqual(siblingRoom.accessibleChannelIds, [])

  const foreignOrg = await loadMcpRunScopeContext(prisma, { ...scopedActor, tenant: {
    ...scopedActor.tenant, organizationId: parseOrganizationId('10000000-0000-4000-8000-00000000000f'),
  } }, runtime)
  assert.deepEqual(foreignOrg.accessibleTeamIds, [])
  assert.deepEqual(foreignOrg.accessibleProjectIds, [])
  assert.deepEqual(foreignOrg.accessibleChannelIds, [])
})
