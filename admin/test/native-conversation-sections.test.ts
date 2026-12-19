import assert from 'node:assert/strict'
import test from 'node:test'
import {
  conversationTicketsProjectId, currentDmConversation, nativeConversationChoices, resolveConversationAgent,
} from '../src/components/features/channels/channel-tabs'
import {
  canPresentHomeWebAddress, canPresentNativeChatLocation, conversationSectionRoute,
} from '../src/layouts/admin-shell/native-chat-location'
import type { ChannelPanel } from '../src/lib/interface/catalogue.generated'
import type { AgentRecord } from '../src/lib/api-client'
import { supportsConversationSections, type NativeShellInfo } from '../src/lib/native-shell'
import { resolveBack } from '../src/navigation/back'
import { createPhoneHistoryLedger, recordPhoneHistory } from '../src/navigation/phone-navigation-ledger'

const room = '46b2934f-1352-4474-9c10-4342d986b151'
const thread = 'bab302ca-50cd-44a5-b135-0214a10d167e'
const message = '063d4b0c-2598-42ce-b9aa-01f4b1ce0221'
const path = '/channels/' + room + '/threads/' + thread
const ios: NativeShellInfo = { platform: 'ios', formFactor: 'phone', channelPanels: 1, conversationSections: 1 }
const pad: NativeShellInfo = { ...ios, formFactor: 'ipad', nativeStack: 1 }
const android: NativeShellInfo = { ...ios, platform: 'android' }
const older: NativeShellInfo = { platform: 'ios', channelPanels: 1 }
const native = (shell: NativeShellInfo, search: string, state?: unknown, pathname = path) =>
  canPresentNativeChatLocation(pathname, { pathname, search, hash: '', state }, 'POP', null, shell)

const picker = (...ids: string[]): ChannelPanel => ({
  id: path, label: 'Sections', layout: 'picker',
  controls: ids.map(id => ({ id, role: 'choice', label: id, selected: id === 'messages' })),
})
const choose = (value: string) => ({ id: 'channel-section', value })
const web = (value: string) => ({ id: 'present-web', value })
const entry = { address: path + '?message=' + message, key: 'native', state: { highlightMessageId: message } }

test('only a current, matching agent DM thread supplies a project or reader controls', () => {
  const channel = { id: room, defaultThreadId: 'general', type: 'dm' as const }
  const agent = { id: 'agent' }
  const record = { channel, id: thread, agentId: agent.id, isGeneral: false,
    source: { kind: 'project', projectId: 'board' } }
  const found = currentDmConversation(channel, thread, agent, record)
  assert.equal(conversationTicketsProjectId(found), 'board')
  assert.ok(currentDmConversation(channel, thread, agent, { ...record, source: null }))
  for (const rejected of [
    currentDmConversation(channel, thread, null, record),
    currentDmConversation(channel, thread, agent, undefined),
    currentDmConversation(channel, thread, agent, { ...record, agentId: 'other' }),
    currentDmConversation(channel, thread, agent, { ...record, isGeneral: true }),
    currentDmConversation(channel, thread, agent, { ...record, id: 'previous' }),
    currentDmConversation({ ...channel, defaultThreadId: thread }, thread, agent, record),
    currentDmConversation({ ...channel, id: 'other' }, thread, agent, record),
    currentDmConversation({ ...channel, type: 'standard' }, thread, agent, record),
    currentDmConversation({ ...channel, isGroupDm: true }, thread, agent, record),
  ]) assert.equal(rejected, null)
})

test('a PA listed twice is one subject, but a second agent cannot grant its sections', () => {
  const personal = { id: 'pa' } as AgentRecord
  const conversation = { isPersonalAssistantConversation: true, isConversationSurface: true,
    personalAssistantAgent: personal }
  assert.equal(resolveConversationAgent({ ...conversation, boundAgents: [{ ...personal }] }), personal)
  assert.equal(resolveConversationAgent({ ...conversation, boundAgents: [personal, { ...personal, id: 'two' }] }), null)
})

test('the picker adds eligible choices only to capable shells and keeps old manager access', () => {
  const tabs = { ticketsProjectId: 'board', triggersTabAvailable: true, managedTriggersTabAvailable: false }
  for (const shell of [older, null, { conversationSections: 1 } as const]) {
    assert.deepEqual(nativeConversationChoices(tabs, supportsConversationSections(shell)),
      { showTicketsTab: false, showTriggersTab: false })
  }
  assert.equal(nativeConversationChoices({ ...tabs, managedTriggersTabAvailable: true }, false).showTriggersTab, true)
  for (const shell of [ios, pad, android]) {
    assert.deepEqual(nativeConversationChoices(tabs, supportsConversationSections(shell)),
      { showTicketsTab: true, showTriggersTab: true })
    assert.deepEqual(nativeConversationChoices({ ...tabs, ticketsProjectId: null }, true),
      { showTicketsTab: false, showTriggersTab: true })
  }
})

test('cold links only enter a transcript that implements their whole query', () => {
  for (const shell of [ios, pad, android, older, { ...older, platform: 'android' }]) {
    assert.equal(native(shell, '?tab=tickets'), false)
    assert.equal(native(shell, '?tab=files&tab=triggers'), false)
    assert.equal(native(shell, '?tab=files', undefined, path + '/replies/' + message), false)
    assert.equal(native(shell, '?tab=files', { interfaceChatPresenter: 'web' }), false)
    assert.equal(native(shell, ''), true)
  }
  for (const tab of ['messages', 'files', 'conversations']) {
    assert.equal(native(android, '?tab=' + tab), true)
    assert.equal(native({ ...older, platform: 'android' }, '?tab=' + tab), false)
  }
  for (const tab of ['triggers', 'agents', 'to-dos', 'automations']) {
    assert.equal(native(android, '?tab=' + tab), false)
    assert.equal(native(ios, '?tab=' + tab), true)
    assert.equal(native(pad, '?tab=' + tab), true)
  }
  assert.equal(native(older, '?tab=triggers'), false)
  assert.equal(native(older, '?tab=files'), true)
  for (const search of ['?message=' + message, '?messageId=' + message, '?message=' + message + '&tab=files']) {
    assert.equal(native(android, search), false)
    assert.equal(native(ios, search), true)
  }
  assert.equal(native(android, '', { highlightMessageId: message }), false)
  assert.equal(native(ios, '', { highlightMessageId: message }), true)
  assert.equal(native(android, '', undefined, '/channels/' + room + '/info'), true)
  assert.equal(native(android, '', undefined, path + '/info'), false)
  assert.equal(native(android, '?tab=files', undefined, path + '/info'), false)
  assert.equal(native(ios, '', undefined, path + '/info'), true)
})

test('Compose owns the expanded panels, message jumps and connected inbox search it can render', () => {
  const compose: NativeShellInfo = { ...android, androidPages: 2 }
  for (const tab of ['triggers', 'agents', 'to-dos', 'automations']) {
    assert.equal(native(compose, '?tab=' + tab), true)
    assert.equal(native(compose, '?tab=' + tab + '&tab=files'), false)
  }
  assert.equal(native({ ...compose, conversationSections: undefined }, '?tab=triggers'), false)
  assert.equal(native(compose, '?message=' + message), true)
  assert.equal(native(compose, '', { highlightMessageId: message }), true)
  assert.equal(native(compose, '?tab=files', undefined, path + '/replies/' + message), false)
  assert.equal(native(compose, '?query=proof', undefined, '/channels/inbox/all'), true)
  assert.equal(native(compose, '?query=proof', { interfaceChatPresenter: 'web' }, '/channels/inbox/all'), false)
})

test('a web tab pushes over the exact native caller and Back pops to its message link', () => {
  for (const shell of [ios, pad]) {
    const result = conversationSectionRoute(entry, picker('tickets'), choose('tickets'), shell)
    assert.ok(result)
    assert.equal(result.to, path + '?tab=tickets')
    assert.deepEqual(result.options, { state: { interfaceChatOriginKey: entry.key, interfaceChatPresenter: 'web' } })
    const ledger = recordPhoneHistory(createPhoneHistoryLedger(entry.key, entry.address), 'PUSH', 'web', result.to)
    const action = resolveBack({ pathname: path, state: result.options.state, ledger, owners: null })
    assert.ok(action?.kind === 'route' && action.mode === 'pop')
    assert.equal(ledger.entries[ledger.index - 1]?.path, entry.address)
    assert.equal(native(shell, '?message=' + message, entry.state), true)
  }
})

test('the current picker rejects stale or disabled choices, wrong rooms, replies and forged addresses', () => {
  const model = picker('tickets')
  for (const current of [null, picker('messages'), { ...model, id: '/channels/' + room },
    { ...model, controls: model.controls.map(control => ({ ...control, disabled: true })) }]) {
    assert.equal(conversationSectionRoute(entry, current, choose('tickets'), ios), null)
  }
  const replies = path + '/replies/' + message
  assert.equal(conversationSectionRoute({ ...entry, address: replies }, { ...model, id: replies },
    choose('tickets'), ios), null)
  assert.equal(conversationSectionRoute(entry, model, choose('tickets'), older), null)
  assert.equal(conversationSectionRoute(entry, model, choose('tickets&message=other'), ios), null)
  assert.equal(conversationSectionRoute(entry, model, choose(path + '?tab=tickets'), ios), null)
  assert.equal(conversationSectionRoute(entry, picker('messages'), choose('messages'), ios), null)
})

test('native panels stay native and Android routes unsupported choices straight to web', () => {
  const page = { key: 'current', address: path }
  for (const shell of [ios, pad, android]) {
    for (const tab of ['files', 'conversations']) {
      const result = conversationSectionRoute(page, picker(tab), choose(tab), shell)
      assert.equal(result?.to, path + '?tab=' + tab)
      assert.equal(result?.options.replace, true)
    }
  }
  for (const tab of ['tickets', 'triggers', 'to-dos', 'agents', 'automations']) {
    const result = conversationSectionRoute(page, picker(tab), choose(tab), android)
    assert.equal(result?.to, path + '?tab=' + tab)
    assert.deepEqual(result?.options, { state: { interfaceChatOriginKey: 'current', interfaceChatPresenter: 'web' } })
  }
  assert.equal(conversationSectionRoute(page, picker('triggers'), choose('triggers'), ios)?.options.replace, true)
})

test('PA setup opens the hosted Triggers tab only for a currently published thread', () => {
  const to = path + '?tab=triggers'
  const model = picker('triggers')
  const result = conversationSectionRoute(entry, model, web(to), ios)
  const state = { interfaceChatOriginKey: 'native', interfaceChatPresenter: 'web' }
  assert.deepEqual(result, { to, options: { state } })
  const selected = { ...model, controls: model.controls.map(control => ({ ...control, selected: true })) }
  assert.deepEqual(conversationSectionRoute({ ...entry, address: to }, selected, web(to), ios), result)
  assert.equal(native(ios, '?tab=triggers', result?.options.state), false)
  assert.equal(conversationSectionRoute(entry, picker('messages'), web(to), ios), null)
  assert.equal(conversationSectionRoute(entry, model, web(to.replace(thread, message)), ios), null)
})

test('home-owned chats supply only a canonical internal thread address for either handoff', () => {
  for (const action of [web, choose]) {
    assert.equal(canPresentHomeWebAddress(action(path + '?tab=tickets')), true)
    assert.equal(canPresentHomeWebAddress(action(path + '?tab=triggers')), true)
    for (const bad of ['tickets', '//elsewhere.test', 'https://elsewhere.test' + path, '/channels?tab=tickets',
      path + '?tab=tickets#more', path + '?message=' + message + '&tab=tickets', path + '?tab=tickets&tab=files',
      path + '/replies/' + message + '?tab=tickets', '/channels/' + room + '?tab=tickets',
      path.replace(thread, 'no-id') + '?tab=tickets']) assert.equal(canPresentHomeWebAddress(action(bad)), false, bad)
  }
  assert.equal(canPresentHomeWebAddress(choose('/settings/accounts')), false)
  assert.equal(canPresentHomeWebAddress(web('/settings/accounts')), true)
})
