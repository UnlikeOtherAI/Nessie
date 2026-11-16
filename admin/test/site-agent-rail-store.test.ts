import assert from 'node:assert/strict'
import test from 'node:test'
import { createSiteAgentRailStore } from '../src/providers/site-agent-rail-store.js'
import { siteAgentRailMode } from '../src/providers/site-agent-context.js'

test('a page specialist is scoped to its route and an old cleanup cannot remove its replacement', () => {
  const store = createSiteAgentRailStore()
  const first = { label: 'First', mount: {} as HTMLElement }
  const second = { label: 'Second', mount: {} as HTMLElement }
  let updates = 0
  const unsubscribe = store.subscribe(() => { updates += 1 })
  const removeFirst = store.registerPageAssistant('agent', '/agent/1', first)
  assert.equal(store.pageAssistant('/agent/2'), undefined)
  assert.equal(store.pageAssistant('/agent/1'), first)
  const removeSecond = store.registerPageAssistant('agent', '/agent/1', second)
  removeFirst()
  assert.equal(store.pageAssistant('/agent/1'), second)
  removeSecond()
  assert.equal(store.pageAssistant('/agent/1'), undefined)
  assert.equal(updates, 3)
  unsubscribe()
})

test('unavailable specialist and Help addresses resolve to a usable panel', () => {
  assert.equal(siteAgentRailMode('page', true, true), 'page')
  assert.equal(siteAgentRailMode('page', true, false), 'chat')
  assert.equal(siteAgentRailMode('page', false, false), 'chat')
  assert.equal(siteAgentRailMode('help', false, true), 'chat')
  assert.equal(siteAgentRailMode('chat', true, true), 'chat')
})
