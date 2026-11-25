import assert from 'node:assert/strict'
import test from 'node:test'
import { readDirectory, roomAgent, workspaceLocation, type Directory }
  from '../../modules/nessie-chat/android-ui/workspace-data'

const room = 'b25090fb-cd82-4ef1-8450-a359dc523ad3'
const thread = '6ac4388e-d91d-40fd-b7ad-925286e2abde'
const root = '212ff19c-3d15-4d34-89c1-1876af93604c'
const channelPath = '/channels/' + room
const conversationPath = channelPath + '/threads/' + thread
const replyPath = conversationPath + '/replies/' + root

test('Android workspace classifies the native reply and inspection routes and leaves exact-message links in web', () => {
  assert.deepEqual(workspaceLocation(replyPath), { kind: 'room', channelId: room, threadId: thread, rootId: root })
  assert.deepEqual(workspaceLocation(channelPath + '/files'), { kind: 'files', channelId: room })
  assert.deepEqual(workspaceLocation(channelPath + '/INFO/'), { kind: 'info', channelId: room })
  assert.deepEqual(workspaceLocation(channelPath + '/search'), { kind: 'search', channelId: room })
  assert.deepEqual(workspaceLocation(conversationPath + '/info'), { kind: 'web' })
  assert.deepEqual(workspaceLocation(replyPath + '?message=' + root), { kind: 'web' })
  assert.deepEqual(workspaceLocation(channelPath + '?tab=files'), { kind: 'web' })
  assert.deepEqual(workspaceLocation('/channels/new'), { kind: 'creation', form: 'message' })
  assert.deepEqual(workspaceLocation('/compose/project'), { kind: 'creation', form: 'project' })
  assert.deepEqual(workspaceLocation('/account-menu'), { kind: 'account' })
})

test('the native agent home follows private channel membership and personal assistant identity', () => {
  const owned = { id: 'personal-agent' }
  const agent = { id: 'agent', channelIds: [room] }
  const directory: Directory = {
    me: {}, channels: [], agents: [{ id: 'other', channelIds: [thread] }, agent],
    assistant: { channel: { id: 'personal' }, agent: owned },
  }
  assert.equal(roomAgent(directory, { id: room, type: 'dm' }), agent)
  assert.equal(roomAgent(directory, { id: room, type: 'dm', isGroupDm: true }), undefined)
  assert.equal(roomAgent(directory, { id: room, type: 'standard' }), undefined)
  assert.equal(roomAgent(directory, { id: 'personal' }), owned)
})

test('the native directory refuses a returned session for a different user, organization or team', async () => {
  const scope = { userId: 'user', teamId: 'team', organizationId: 'org' }
  const identity = {
    user: { id: scope.userId }, context: { teamId: scope.teamId, organizationId: scope.organizationId },
  }
  const api = { ...scope, get: async (path: string) => path === '/api/auth/me' ? identity : [] }
  assert.deepEqual(await readDirectory(api, 'scope changed'), {
    me: identity, channels: [], agents: [], assistant: {},
  })
  for (const stale of [
    { ...api, userId: 'other' }, { ...api, organizationId: 'other' }, { ...api, teamId: 'other' },
  ]) {
    await assert.rejects(readDirectory(stale, 'scope changed'), /scope changed/)
  }
})
