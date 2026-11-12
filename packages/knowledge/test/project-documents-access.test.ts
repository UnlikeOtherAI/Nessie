import assert from 'node:assert/strict'
import test from 'node:test'
import { canReadSpace, canWriteSpace, type SpaceViewer } from '../src/access.js'

const space: Parameters<typeof canReadSpace>[0] = {
  projectId: 'project', teamId: null, channelId: null, createdBy: 'someone-else',
  visibility: 'project', writeRestricted: false, sensitivityTier: 'normal',
  ownerAgentId: null, privateToAgentId: null, memberUserIds: [], memberAgentIds: [],
}
const viewer: SpaceViewer = {
  team: { teamId: 'team', projectIds: new Set(['project']), agentIds: new Set(['agent']) },
  baseEntitled: true, bypass: false, organizationRole: 'admin', uoaMembershipVerified: true,
  userId: 'reader', projectIds: new Set(), visibleAgentIds: new Set(),
}

test('organisation managers read project spaces without gaining private, agent-home or write access', () => {
  for (const organizationRole of ['owner', 'admin']) {
    const manager = { ...viewer, organizationRole }
    assert.equal(canReadSpace(space, manager), true)
    assert.equal(canWriteSpace(space, manager), false)
    assert.equal(canReadSpace({ ...space, visibility: 'private' }, manager), false)
    assert.equal(canReadSpace({ ...space, ownerAgentId: 'agent' }, manager), false)
    assert.equal(canReadSpace({ ...space, projectId: 'other-team-project' }, manager), false)
    assert.equal(canReadSpace(space, { ...manager, team: null }), false)
    assert.equal(canReadSpace(space, { ...manager, baseEntitled: false }), false)
    assert.equal(canReadSpace(space, { ...manager, organizationRole: 'member' }), false)
  }
})

test('explicit project participation retains its read and write access', () => {
  const member = { ...viewer, organizationRole: 'member', projectIds: new Set(['project']) }
  assert.equal(canReadSpace(space, member), true)
  assert.equal(canWriteSpace(space, member), true)
  assert.equal(canWriteSpace({ ...space, writeRestricted: true }, member), false)
})
