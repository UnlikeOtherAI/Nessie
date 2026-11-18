import assert from 'node:assert/strict'
import test from 'node:test'
import { buildFamilyChats, familyChatName, orderFamilyChats } from '../src/family/chat/chat-list'
import {
  chatsOneToOneOnly,
  familyNewChatPath,
  newChatChoices,
  newGroupChatLabel,
  planNewChat,
  readNewChatChoice,
} from '../src/family/chat/new-chat'
import { familyChatSurfaces } from '../src/family/chat/surfaces'
import { matchSurface } from '../src/navigation/surfaces'
import type { AgentRecord, ChannelRecord, UserRecord } from '../src/lib/api-client'

const at = (minute: number): string => new Date(Date.UTC(2026, 10, 17, 9, minute)).toISOString()

const channel = (id: string, over: Partial<ChannelRecord> = {}): ChannelRecord => ({
  createdAt: at(0), defaultThreadId: `${id}-thread`, id, label: id, organizationId: 'org', projectId: 'home',
  projectName: null, teamId: 'team', teamName: null, type: 'standard', updatedAt: at(0), viewerCanManage: true,
  viewerCanManageAgents: false, viewerIsMember: true, visibility: 'protected', ...over,
} as ChannelRecord)

const user = (id: string, name: string, channelIds: string[]): UserRecord =>
  ({ channelIds, displayName: name, id } as UserRecord)

const agent = (id: string, name: string, channelIds: string[], over: Partial<AgentRecord> = {}): AgentRecord =>
  ({ channelIds, id, name, ...over } as AgentRecord)

const words = { familyChat: 'Family', listSeparator: ', ', nessie: 'Nessie', someone: 'Someone', you: 'You' }

test('the family chat comes first, then every other chat newest first', () => {
  const channels = [
    channel('older-group', { lastMessageAt: at(5) }),
    channel('family', { createdAt: at(0), lastMessageAt: at(1), topic: 'The Carters', visibility: 'public' }),
    channel('dad', { dmUserId: 'dad', lastMessageAt: at(9), type: 'dm', visibility: 'private' }),
    channel('tick', { createdAt: at(7), lastMessageAt: null, type: 'dm', visibility: 'private' }),
    channel('pa', { lastMessageAt: at(3), systemChannelType: 'personal_assistant', type: 'dm', visibility: 'private' }),
    channel('elsewhere', { createdAt: at(2), viewerIsMember: false, visibility: 'public', lastMessageAt: at(10) }),
    channel('archived', { archivedAt: at(8), lastMessageAt: at(11) }),
  ]
  const chats = buildFamilyChats({
    agents: [agent('tick-agent', 'Tick', ['tick'])],
    channels,
    meUserId: 'mum',
    personalAssistantChannelId: 'pa',
    users: [user('mum', 'Sarah Carter', ['family', 'older-group']), user('dad', 'Dan Carter', ['family', 'older-group'])],
  })
  assert.deepEqual(chats.map((chat) => [chat.channel.id, chat.kind]), [
    ['family', 'family'],
    ['dad', 'person'],
    ['tick', 'helper'],
    ['older-group', 'group'],
    ['pa', 'helper'],
  ])
  assert.deepEqual(chats.map((chat) => familyChatName(chat, words)), ['The Carters', 'Dan Carter', 'Tick', 'Dan', 'Nessie'])
  // The order is the list's own rule, not the order the rows arrived in.
  assert.deepEqual(orderFamilyChats([...chats].reverse()).map((chat) => chat.channel.id),
    chats.map((chat) => chat.channel.id))
})

test('the family chat is found by what it is, not by its name', () => {
  const chats = buildFamilyChats({
    agents: [],
    channels: [
      channel('newer-public', { createdAt: at(4), label: 'general', visibility: 'public' }),
      channel('main', { createdAt: at(1), label: 'renamed', visibility: 'public' }),
    ],
    meUserId: 'mum', personalAssistantChannelId: null, users: [],
  })
  assert.equal(chats.find((chat) => chat.kind === 'family')?.channel.id, 'main')
})

test('a group chat nobody named is called by who is in it; a named one by its name', () => {
  const [unnamed, named] = buildFamilyChats({
    agents: [agent('basil', 'Basil', ['g1'])],
    channels: [channel('g1', { lastMessageAt: at(2) }), channel('g2', { lastMessageAt: at(1), topic: 'Fotbalový víkend' })],
    meUserId: 'mum', personalAssistantChannelId: null,
    users: [user('mum', 'Sarah', ['g1', 'g2']), user('tom', 'Tom Carter', ['g1', 'g2'])],
  })
  assert.equal(familyChatName(unnamed!, words), 'Tom, Basil')
  assert.equal(familyChatName(named!, words), 'Fotbalový víkend')
})

test('New chat: one person or one helper is one to one; several make a group', () => {
  const oneToOneOnly = (id: string) => id === 'nessie'
  assert.deepEqual(planNewChat({ agentIds: [], name: '', userIds: [] }, oneToOneOnly), { kind: 'empty' })
  assert.deepEqual(planNewChat({ agentIds: [], name: 'ignored', userIds: ['dad'] }, oneToOneOnly),
    { kind: 'one-to-one', userId: 'dad' })
  assert.deepEqual(planNewChat({ agentIds: ['tick'], name: '', userIds: [] }, oneToOneOnly),
    { kind: 'one-to-one', agentId: 'tick' })
  assert.deepEqual(planNewChat({ agentIds: [], name: '  ', userIds: ['dad', 'tom', 'dad'] }, oneToOneOnly),
    { agentIds: [], kind: 'group', topic: null, userIds: ['dad', 'tom'] })
  assert.deepEqual(planNewChat({ agentIds: ['tick'], name: ' Football weekend ', userIds: ['tom'] }, oneToOneOnly),
    { agentIds: ['tick'], kind: 'group', topic: 'Football weekend', userIds: ['tom'] })
  assert.deepEqual(planNewChat({ agentIds: ['nessie'], name: '', userIds: ['tom'] }, oneToOneOnly),
    { agentId: 'nessie', kind: 'one-to-one-only' })
})

test('New chat offers everyone else, Nessie to everybody and the family\'s helpers to parents', () => {
  const agents = [
    agent('nessie', 'Nessie', [], { agentKind: 'personal_assistant', dmAddressable: true, systemManaged: true,
      visibility: 'team' }),
    agent('designer', 'Agent Designer', [], { dmAddressable: true, systemManaged: true, visibility: 'team' }),
    agent('tick', 'Tick', [], { systemManaged: false, visibility: 'team' }),
    // A hired helper: the family's members may start a chat with it.
    agent('digit', 'Digit', [], { dmAddressable: true, membersMayStartChat: true, systemManaged: false,
      visibility: 'team' }),
  ]
  const users = [user('mum', 'Sarah', []), user('tom', 'Tom', []),
    { ...user('gone', 'Gone', []), deactivatedAt: at(1) } as UserRecord]
  const parent = newChatChoices({ agents, meUserId: 'mum', parent: true, users })
  assert.deepEqual(parent.people.map((person) => person.id), ['tom'])
  assert.deepEqual(parent.helpers.map((helper) => helper.id), ['nessie', 'tick', 'digit'])
  const child = newChatChoices({ agents, meUserId: 'tom', parent: false, users })
  assert.deepEqual(child.helpers.map((helper) => helper.id), ['nessie', 'digit'])
  // Nessie never joins a group; a parent may put Digit in one, anybody else chats with it alone.
  assert.equal(chatsOneToOneOnly(agents[0]!, { parent: true }), true)
  assert.equal(chatsOneToOneOnly(agents[2]!, { parent: true }), false)
  assert.equal(chatsOneToOneOnly(agents[3]!, { parent: true }), false)
  assert.equal(chatsOneToOneOnly(agents[3]!, { parent: false }), true)
})

test('New chat opens from anywhere with people or a helper already chosen', () => {
  const path = familyNewChatPath({ agentIds: ['tick'], userIds: ['dad', 'tom'] })
  assert.equal(path, '/family/chat/new?person=dad&person=tom&helper=tick')
  assert.deepEqual(readNewChatChoice(new URL(path, 'http://x').searchParams), { agentIds: ['tick'], userIds: ['dad', 'tom'] })
  assert.equal(familyNewChatPath(), '/family/chat/new')
  assert.match(newGroupChatLabel(() => 0.5), /^chat-[0-9a-z]{8}$/)
})

test('every chat screen is a family-chat surface under the Chat root', () => {
  for (const path of ['/family/chat', '/family/chat/new', '/family/chat/c1', '/family/chat/c1/threads/t1/replies/m1']) {
    const matched = matchSurface(path)
    assert.equal(matched?.surface.section, 'family-chat', path)
    assert.equal(matched?.surface.root, '/family/chat', path)
  }
  assert.equal(matchSurface('/family/chat/new')?.surface.identityOf?.(matchSurface('/family/chat/new')!.match), 'new-chat')
  assert.ok(familyChatSurfaces.length >= 4)
})
