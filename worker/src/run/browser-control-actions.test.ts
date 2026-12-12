import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { observeBrowser } from '@nessie/browser-cloud'

import { BrowserControlError, BrowserControlRequestSchema } from '@unlikeotherai/kelpie-shared/browser-control'

import { commonBrowserAction, ObservedBrowserReferences } from './browser-control-actions.js'

test('observed refs belong to one tab and one snapshot; input values stay out of snapshots', () => {
  const refs = new ObservedBrowserReferences()
  const observation = { snapshotVersion: 1, url: 'https://example.test', title: 'Page',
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

test('projection filters before refs and bounds and never exposes private metadata', () => {
  const refs = new ObservedBrowserReferences()
  const snapshot = refs.snapshot('own', { snapshotVersion: 1, url: '', title: '', nodes: [
    { nodeId: 10, role: 'StaticText', name: 'private', snapshotExcluded: true },
    { nodeId: 11, role: 'textbox', name: 'Label' },
    { nodeId: 12, role: 'button', name: 'private', snapshotName: '' },
  ] }, { maxElements: 1 })
  assert.equal(snapshot.elements?.length, 1)
  assert.equal(snapshot.elements?.[0]?.name, 'Label')
  assert.equal(refs.nodeId('own', snapshot.elements![0]!.ref), 11)
  assert.ok(!JSON.stringify(snapshot).includes('private'))
  assert.ok(!JSON.stringify(snapshot).includes('snapshotVersion'))
  assert.throws(() => refs.snapshot('own', { url: '', title: '', nodes: [] }, {}),
    (error: unknown) => error instanceof BrowserControlError && error.code === 'GUEST_UPGRADE_REQUIRED')
  assert.throws(() => refs.nodeId('own', snapshot.elements![0]!.ref), BrowserControlError)
})


test('real AX fixture travels through cloud observation and common refs without editable values', async () => {
  const tree = JSON.parse(readFileSync(new URL('../../../packages/browser-cloud/test/fixtures/editable-ax.json', import.meta.url), 'utf8')) as {
    nodes: Array<{ backendDOMNodeId?: number; name?: { value?: string } }>
  }
  const observation = await observeBrowser({
    call: async (method) => method === 'Accessibility.getFullAXTree' ? tree : {},
    isPasswordField: async () => false,
  }, { scrub: (text) => text })
  assert.ok(observation.nodes.some((node) => node.name.includes('textarea-secret-marker')), 'rich legacy output remains intact')
  const refs = new ObservedBrowserReferences()
  const snapshot = refs.snapshot('own', observation, {})
  for (const secret of ['input-secret-marker', 'textarea-secret-marker', 'editor-secret-marker', 'unlabelled-editor-secret-marker', 'related-editor-secret-marker']) {
    assert.ok(!JSON.stringify(snapshot).includes(secret), secret)
  }
  const field = snapshot.elements?.find((node) => node.role === 'textbox' && node.name === 'Textarea label')
  assert.ok(field)
  assert.equal(refs.nodeId('own', field.ref), observation.nodes.find((node) => node.role === 'textbox' && node.name === 'Textarea label')?.nodeId)
})
