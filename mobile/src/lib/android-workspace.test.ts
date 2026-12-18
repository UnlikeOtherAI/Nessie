import assert from 'node:assert/strict'
import test from 'node:test'
import { workspaceTheme } from '../../modules/nessie-chat/android-ui/workspace-theme'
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
  for (const tab of ['files', 'conversations', 'messages']) {
    assert.deepEqual(workspaceLocation(channelPath + '?tab=' + tab), {
      kind: 'room', channelId: room, threadId: undefined, rootId: undefined, tab,
    })
  }
  for (const tab of ['tickets', 'triggers', 'automations', 'to-dos', 'agents']) {
    assert.deepEqual(workspaceLocation(conversationPath + '?tab=' + tab), { kind: 'web' })
  }
  assert.deepEqual(workspaceLocation('/channels/new'), { kind: 'creation', form: 'message' })
  assert.deepEqual(workspaceLocation('/compose/project'), { kind: 'creation', form: 'project' })
  assert.deepEqual(workspaceLocation('/account-menu'), { kind: 'account' })
})

test('the native agent home follows private channel membership and personal assistant identity', () => {
  const owned = { id: 'personal-agent' }
  const agent = { id: 'agent', channelIds: [room] }
  const directory: Directory = {
    me: {}, channels: [], people: [], agents: [{ id: 'other', channelIds: [thread] }, agent],
    assistant: { channel: { id: 'personal' }, agent: owned },
  }
  assert.equal(roomAgent(directory, { id: room, type: 'dm' }), agent)
  assert.equal(roomAgent(directory, { id: room, type: 'dm', isGroupDm: true }), undefined)
  assert.equal(roomAgent(directory, { id: room, type: 'standard' }), undefined)
  assert.equal(roomAgent(directory, { id: 'personal', type: 'dm' }), owned)
})

test('the native directory refuses a returned session for a different user, organization or team', async () => {
  const scope = { userId: 'user', teamId: 'team', organizationId: 'org' }
  const identity = {
    user: { id: scope.userId }, context: { teamId: scope.teamId, organizationId: scope.organizationId },
  }
  const people = [{ id: 'matej', displayName: 'Matěj Machač' }]
  const api = { ...scope, get: async (path: string) => path === '/api/auth/me' ? identity : path === '/api/v1/identity/users' ? people : [] }
  assert.deepEqual(await readDirectory(api, 'scope changed'), {
    me: identity, channels: [], people, agents: [], assistant: {},
  })
  const noDirectory = { ...api, get: async (path: string) => {
    if (path === '/api/v1/identity/users') throw new Error('unavailable')
    return api.get(path)
  } }
  assert.deepEqual((await readDirectory(noDirectory, 'scope changed')).people, [])
  for (const stale of [
    { ...api, userId: 'other' }, { ...api, organizationId: 'other' }, { ...api, teamId: 'other' },
  ]) {
    await assert.rejects(readDirectory(stale, 'scope changed'), /scope changed/)
  }
})

test('workspace surfaces preserve content and accent roles in light and dark even with separate sidebar colors', () => {
  const navigation = {
    list: '#263349', ink: '#fff3e8', muted: '#cfc9de', rail: '#182736', railInk: '#fbe8ca',
    accent: '#9da6ea', onAccent: '#17182a', selection: '#273748',
  }
  const themes = [
    { surface: '#fffaf0', text: '#242121', textMuted: '#665c55', contentAccent: '#ffb853', contentOnAccent: '#291800',
      controlSurface: '#f5efdf', divider: '#dfd5c5', link: '#784500', contentSelection: '#ffe9bf' },
    { surface: '#241f2a', text: '#f5edf4', textMuted: '#c7b7c5', contentAccent: '#d4b1ed', contentOnAccent: '#261639',
      controlSurface: '#2c2433', divider: '#494050', link: '#ebccff', contentSelection: '#422f50' },
  ]
  for (const input of themes) {
    const theme = workspaceTheme({ ...navigation, ...input })
    assert.equal(theme.surface, input.surface)
    assert.equal(theme.ink, input.text)
    assert.equal(theme.muted, input.textMuted)
    assert.equal(theme.rail, navigation.rail)
    assert.equal(theme.railInk, navigation.railInk)
    assert.equal(theme.accent, input.contentAccent)
    assert.equal(theme.onAccent, input.contentOnAccent)
    assert.equal(theme.selection, input.contentSelection)
    for (const role of ['controlSurface', 'divider', 'link'] as const) {
      assert.equal(theme[role], input[role])
    }
  }
  const fallback = workspaceTheme({})
  assert.equal(fallback.accent, fallback.ink)
  assert.equal(fallback.onAccent, fallback.surface)
})
