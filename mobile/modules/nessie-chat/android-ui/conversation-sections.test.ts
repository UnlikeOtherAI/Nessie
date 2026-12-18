import assert from 'node:assert/strict'
import test from 'node:test'
import { messageCardPresentation } from './card-model'
import { messageCommands, roomThreadPath } from './conversation-model'
import { chooseSection, roomSections, roomTabs, sectionModel } from './conversation-sections'
import { workspaceLocation } from './workspace-data'

const channelId = '00000000-0000-4000-8000-000000000001'
const threadId = '00000000-0000-4000-8000-000000000002'
const agentId = '00000000-0000-4000-8000-000000000003'
const id = '00000000-0000-4000-8000-000000000004'
const path = roomThreadPath(channelId, threadId)
const channel = { id: channelId, type: 'dm', viewerCanPost: true }
const message = { id, agentId, role: 'assistant', threadId }
const controls = ['messages', 'files', 'conversations', 'tickets', 'triggers', 'to-dos'].map(value =>
  ({ id: value, role: 'choice', label: value }))
const model = { id: path, controls }

test('only a single supported room tab is native, with no exact-message or reply query bypass', () => {
  for (const tab of ['files', 'messages', 'conversations']) {
    const address = path + '?tab=' + tab
    assert.deepEqual(workspaceLocation(address), { kind: 'room', channelId, threadId, rootId: undefined, tab })
    assert.deepEqual(sectionModel(model, address), model)
    assert.deepEqual(roomSections(model, address, true).map(section => section.value), controls.map(c => c.id))
    assert.equal(sectionModel({ ...model, id: address }, address), null)
    assert.deepEqual(workspaceLocation(path + '/replies/' + id + '?tab=' + tab), { kind: 'web' })
  }
  for (const query of ['tab=tickets', 'tab=triggers', 'tab=to-dos', 'message=' + id, 'messageId=' + id,
    'tab=files&tab=messages', 'tab=files?tab=messages', 'tab=files&message=' + id, 'tab=files#fragment']) {
    const address = path + '?' + query
    assert.deepEqual(workspaceLocation(address), { kind: 'web' })
    assert.deepEqual(roomSections(model, address, true), [])
  }
})

test('a cold Conversations link stays on the list when only Messages and Files arrive first', () => {
  for (const limit of [0, 2, controls.length]) {
    const choices = roomSections({ ...model, controls: controls.slice(0, limit) }, path, true)
    const tabs = roomTabs(choices, true, 'Conversations')
    assert.equal(tabs[0].value, 'conversations')
    assert.equal(tabs.filter(tab => tab.value === 'conversations').length, 1)
    assert.equal(roomTabs(choices, false, 'Conversations').some(tab => tab.value === 'conversations'), false)
  }
})

test('native tabs stay local and a hosted choice sends only its current published id', () => {
  const actions: string[][] = []
  const pick = (value: string, panel = model) => chooseSection(roomSections(panel, path, true), value,
    tab => actions.push(['local', tab]), (name, id) => actions.push([name, id]))
  pick('files')
  pick('messages')
  pick('conversations')
  pick('triggers')
  pick('tickets')
  pick('tickets', { ...model, controls: controls.filter(c => c.id !== 'tickets') })
  pick('triggers', { ...model, id: '/channels/other' })
  pick('unpublished')
  assert.deepEqual(actions, [['local', 'files'], ['local', 'messages'], ['local', 'conversations'],
    ['channel-section', 'triggers'], ['channel-section', 'tickets']])
  assert.equal(roomSections(model, path, false).some(tab => tab.value === 'conversations'), false)
})

test('Delete on plain assistant text requires the exact live ticket marker in the writable one-agent DM', () => {
  const marker = { schemaVersion: 1, workId: id, taskId: threadId }
  const ticket = { ...message, content: 'Plain text', metadata: { ticketWorkStarted: marker } }
  const commands = messageCommands(ticket, channel, 'user', undefined, agentId)
  assert.equal(commands.delete, true)
  assert.equal(commands.ticketWorkCard, true)
  assert.equal(commands.edit, false)
  assert.equal(messageCommands(ticket, channel, 'user').delete, false)
  for (const change of [
    { type: 'standard' }, { isGroupDm: true }, { viewerIsMember: false }, { viewerCanPost: false },
  ]) {
    assert.equal(messageCommands(ticket, { ...channel, ...change }, 'user', undefined, agentId).delete, false)
  }
  for (const change of [{ role: 'user' }, { agentId: 'other' }, { rootMessageId: id },
    { deletedAt: 'then' }, { restricted: true }, { metadata: {} }]) {
    assert.equal(messageCommands({ ...ticket, ...change }, channel, 'user', undefined, agentId).delete, false)
  }
  for (const change of [{ schemaVersion: 2 }, { extra: true }, { workId: 'wrong' }, { taskId: null }]) {
    const metadata = { ticketWorkStarted: { ...marker, ...change } }
    assert.equal(messageCommands({ ...ticket, metadata }, channel, 'user', undefined, agentId).delete, false)
  }
  const own = messageCommands({ role: 'user', userId: 'user' }, channel, 'user', undefined, agentId)
  assert.equal(own.delete, true)
  assert.equal(own.ticketWorkCard, false)
})

test('a complete move still links to the original conversation with a verified same-DM reference', () => {
  const pointer = { schemaVersion: 1, agentId, channelId, threadId: id }
  const card = { ...message, metadata: { conversationRef: pointer } }
  const result = messageCardPresentation(card, channelId, agentId)
  assert.deepEqual(result?.reference, { agentId, channelId, threadId: id })
  assert.equal(result?.needsWeb, false)
  assert.deepEqual(result?.components, ['Conversation'])
  assert.equal(messageCardPresentation(card, channelId)?.reference, undefined)
  assert.equal(messageCardPresentation({ ...card, restricted: true }, channelId, agentId), undefined)
  for (const change of [{ channelId: id }, { agentId: id }, { threadId: 'bad/path' }, { schemaVersion: 2 },
    { threadId }, { unknown: 'x' }]) {
    const metadata = { conversationRef: { ...pointer, ...change } }
    assert.equal(messageCardPresentation({ ...message, metadata }, channelId, agentId)?.reference, undefined)
  }
})
