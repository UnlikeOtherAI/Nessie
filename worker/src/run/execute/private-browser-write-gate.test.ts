import assert from 'node:assert/strict'
import test from 'node:test'

import { BROWSER_ACT_TOOL_ID, BROWSER_CONTROL_TOOL_ID, BROWSER_OPEN_TOOL_ID } from '@nessie/runtime'

import { commonBrowserRequest } from '../browser-control-actions.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { blocksPrivateConversationWrite } from './private-conversation-write-gate.js'
import type { RunContext } from './types.js'

/**
 * The private-conversation block for browser writes, by the session a write
 * targets (docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md).
 */
const OWNER = 'owner-1'
const COLLEAGUE = 'colleague-1'

const contextFor = (agentKind: 'personal_assistant' | 'shared', authors: Array<string | null>): RunContext => {
  const sink = createConsumedSourceSink()
  for (const [index, author] of authors.entries()) {
    sink.addPrivateConversationSource({ sourceAuthorUserId: author, sourceChannelId: `private-${index}` })
  }
  return { agent: { agentKind }, consumedSources: sink } as unknown as RunContext
}

const blocks = (
  context: RunContext,
  kind: 'personal' | 'team' | 'private',
  toolName: string = BROWSER_OPEN_TOOL_ID,
) => blocksPrivateConversationWrite({
  browserTarget: { kind, ownerUserId: kind === 'personal' ? OWNER : null },
  context,
  isExternal: false,
  toolName,
})

test('the personal session stays open when its owner wrote every private message read', () => {
  assert.equal(blocks(contextFor('shared', [OWNER, OWNER]), 'personal'), false)
  assert.equal(blocks(contextFor('personal_assistant', [OWNER]), 'personal', BROWSER_ACT_TOOL_ID), false)
})

test('the personal session closes once anyone else’s private message was read', () => {
  assert.equal(blocks(contextFor('shared', [OWNER, COLLEAGUE]), 'personal'), true)
  assert.equal(blocks(contextFor('personal_assistant', [OWNER, COLLEAGUE]), 'personal'), true)
  // A message whose author is unknown is nobody's consent.
  assert.equal(blocks(contextFor('shared', [null]), 'personal', BROWSER_ACT_TOOL_ID), true)
})

test('the team session is closed to every agent after a private read, the Personal Assistant included', () => {
  assert.equal(blocks(contextFor('shared', [OWNER]), 'team'), true)
  assert.equal(blocks(contextFor('personal_assistant', [OWNER]), 'team'), true)
  assert.equal(blocks(contextFor('personal_assistant', [OWNER]), 'team', BROWSER_ACT_TOOL_ID), true)
})

test('a private session names no owner, so any private read closes it, the Personal Assistant included', () => {
  assert.equal(blocks(contextFor('shared', [OWNER]), 'private'), true)
  assert.equal(blocks(contextFor('personal_assistant', [OWNER]), 'private'), true)
  assert.equal(blocks(contextFor('personal_assistant', [COLLEAGUE]), 'private', BROWSER_ACT_TOOL_ID), true)
  // A message whose author is unknown never matches the session's absent owner.
  assert.equal(blocks(contextFor('personal_assistant', [null]), 'private'), true)
})

test('a browser write whose session could not be resolved is closed to every agent after a private read', () => {
  for (const agentKind of ['shared', 'personal_assistant'] as const) {
    assert.equal(blocksPrivateConversationWrite({
      browserTarget: null,
      context: contextFor(agentKind, [OWNER]),
      isExternal: false,
      toolName: BROWSER_ACT_TOOL_ID,
    }), true, agentKind)
  }
})

test('nothing private read, nothing blocked, whatever the session', () => {
  for (const kind of ['personal', 'team', 'private'] as const) {
    assert.equal(blocks(contextFor('shared', []), kind), false)
  }
})

test('common browser requests use the same private-source fence, including URLs on new tabs', () => {
  const context = contextFor('personal_assistant', [OWNER])
  const url = 'https://example.test/?private=data'
  for (const [method, params] of [
    ['tabs.new', { url }], ['tabs.select', {}], ['tabs.close', {}],
    ['tab.goto', { url }], ['tab.type', { ref: 'r1', text: 'private words' }], ['tab.click', { ref: 'r1' }],
    ['page.press', { key: 'Enter' }], ['page.scroll', { deltaY: 20 }],
  ] as const) {
    const args = { request: { version: 1, method, tabId: 'tab-a', params } }
    assert.equal(commonBrowserRequest(args)?.method, method)
    assert.equal(blocksPrivateConversationWrite({ context, isExternal: false, toolName: BROWSER_CONTROL_TOOL_ID,
      args, browserTarget: { kind: 'team', ownerUserId: null } }), true, method)
    assert.equal(blocksPrivateConversationWrite({ context, isExternal: false, toolName: BROWSER_CONTROL_TOOL_ID,
      args, browserTarget: { kind: 'personal', ownerUserId: OWNER } }), false, method)
  }
  for (const method of ['tab.snapshot', 'tab.screenshot', 'tabs.list', 'capabilities', 'documentation']) {
    assert.equal(blocksPrivateConversationWrite({ context, isExternal: false, toolName: BROWSER_CONTROL_TOOL_ID,
      args: { request: { version: 1, method, tabId: 'tab-a', params: {} } },
      browserTarget: { kind: 'team', ownerUserId: null } }), false, method)
  }
})
