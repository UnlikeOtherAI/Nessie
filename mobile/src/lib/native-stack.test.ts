import assert from 'node:assert/strict'
import test from 'node:test'
import type { NativeCopy } from '../i18n/native'
import { nativeStackSections, parseNativeStackTop } from './native-stack'
import { TABS } from './tabs'

test('the stack reports the screen on top', () => {
  assert.deepEqual(parseNativeStackTop('{"kind":"chat","depth":1,"bar":true}'), { kind: 'chat', depth: 1, bar: true })
  assert.equal(parseNativeStackTop('{"kind":"sheet","depth":1,"bar":true}'), null)
  assert.equal(parseNativeStackTop('{"kind":"chat","depth":-1,"bar":true}'), null)
  assert.equal(parseNativeStackTop('not json'), null)
})

test('the iPad\'s sections are the tabs in their order, with what waits in each and what can be created', () => {
  const copy = { creation: {
    message: 'Message', channel: 'Channel', project: 'Project', agent: 'Agent', ticket: 'Ticket',
    website: 'Website', openMenu: 'Open creation menu',
  } } as unknown as NativeCopy
  const sections = nativeStackSections(
    TABS, 'projects', { projects: 3, channels: -1 }, copy, { agent: true, project: true, ticket: false, website: true })
  assert.equal(sections.selected, 'projects')
  const offers = { agent: true, project: true, ticket: false, website: true }
  assert.equal(nativeStackSections(TABS, 'finance', {}, copy, offers).selected,
    null, 'a tab this person does not have')
  assert.deepEqual(sections.items.map(entry => entry.key), TABS.map(tab => tab.key))
  assert.equal(sections.items.find(entry => entry.key === 'projects')?.badge, 3)
  assert.equal(sections.items.find(entry => entry.key === 'channels')?.badge, 0)
  assert.equal(sections.items.find(entry => entry.key === 'channels')?.symbol, 'bubble.left')
  assert.deepEqual(sections.creation.map(entry => entry.id), ['message', 'channel', 'project', 'website', 'agent'])
  assert.equal(sections.creationLabel, 'Open creation menu')
  assert.deepEqual(
    nativeStackSections(TABS, 'channels', {}, copy, { agent: false, project: true, ticket: true, website: false })
      .creation.map(({ id }) => id),
    ['message', 'channel', 'project', 'ticket'], 'a ticket and an agent are offered only where they can be made')
})
