import assert from 'node:assert/strict'
import test from 'node:test'

import { BrowserControlError, BrowserControlRequestSchema } from '@unlikeotherai/kelpie-shared/browser-control'

import { commonBrowserAction, ObservedBrowserReferences } from './browser-control-actions.js'

test('observed refs belong to one tab and one snapshot; input values stay out of snapshots', () => {
  const refs = new ObservedBrowserReferences()
  const observation = { url: 'https://example.test', title: 'Page',
    nodes: [{ nodeId: 47, role: 'textbox', name: 'Email', value: 'private-value' }] }
  const first = refs.snapshot('tab-a', observation, {})
  const ref = first.elements![0]!.ref
  assert.equal(refs.nodeId('tab-a', ref), 47)
  assert.throws(() => refs.nodeId('tab-b', ref), BrowserControlError)
  assert.ok(!JSON.stringify(first).includes('private-value'))
  refs.snapshot('tab-a', observation, {})
  assert.throws(() => refs.nodeId('tab-a', ref), BrowserControlError)
  refs.invalidate('tab-a')
  assert.throws(() => refs.nodeId('tab-a', ref), BrowserControlError)
})

test('common operations preserve the native grammar, appended text and vertical bounds', () => {
  const parse = (method: string, params: Record<string, unknown>) =>
    BrowserControlRequestSchema.parse({ version: 1, method, tabId: 'tab-a', params })
  assert.deepEqual(commonBrowserAction(parse('tab.type', { ref: 'r1', text: 'přidej 字' }), 4), {
    action: 'type', nodeId: 4, text: 'přidej 字',
  })
  assert.throws(() => commonBrowserAction(parse('page.scroll', { deltaX: 1, deltaY: 20 })), BrowserControlError)
  assert.throws(() => commonBrowserAction(parse('page.scroll', { deltaY: 20_000 })), BrowserControlError)
  assert.throws(() => commonBrowserAction(parse('page.press', { key: 'ControlOrMeta+R' })), BrowserControlError)
  assert.equal(commonBrowserAction(parse('locator.fill', { locator: [{ kind: 'label', value: 'Email' }], value: 'x' })), null)
})
