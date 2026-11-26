import assert from 'node:assert/strict'
import test from 'node:test'
import { PERSON_MESSAGE_AUTHORSHIP } from '@nessie/schemas'
import { kelpieSendingBrowser } from '@nessie/runtime/kelpie'
import { selectedKelpieDevice, exactKelpieSelection } from '../src/run/kelpie-selection.js'
import { kelpieResultForModel } from '../src/run/kelpie-result.js'
import { requireKelpieCapability, summarizeKelpieInput } from '../src/run/kelpie-tools.js'

test('a run without a triggering message cannot inherit a browser from the conversation', async () => {
  const db = { message: { findFirst: () => assert.fail('No message was supplied') } }
  for (const messageId of [undefined, null]) {
    assert.equal(await kelpieSendingBrowser(db as never, { messageId, threadId: 'thread' }, 'person'), null)
  }
})

const device = '0cc01d2f-cd03-45e7-96d4-e6aba57b5f79'
test('typed page values never enter a durable tool input summary', () => {
  for (const text of ['hunter2', '739215', 'soukromá poznámka']) {
    const summary = summarizeKelpieInput({ request: { version: 1, method: 'tab.type', tabId: 'tab-1', params: { text } } })
    assert.ok(!summary.includes(text))
    assert.ok(summary.includes('[withheld]'))
  }
})

test('a composer selection stays exact even when the model proposes a different ready browser', () => {
  assert.equal(exactKelpieSelection(device, undefined), device)
  assert.equal(exactKelpieSelection(device, device), device)
  assert.throws(() => exactKelpieSelection(device, 'another-device'), /different Kelpie/)
  assert.equal(exactKelpieSelection(undefined, device), device)
})

test('an old protocol capability is never treated as browser-control v1', () => {
  const old = { capabilities: ['browser.control', 'page.extract'] }
  assert.throws(() => requireKelpieCapability(old, 'browser.control.v1'), /needs an update/u)
  assert.equal(requireKelpieCapability(old, 'page.extract'), old)
})

test('selection is loaded only from the triggering requester’s live person-authored message', async () => {
  let metadata: unknown = { authorship: PERSON_MESSAGE_AUTHORSHIP, kelpieDeviceId: device }
  const context = { run: { messageId: 'trigger', threadId: 'thread' }, prisma: {
    message: { findFirst: async (query: unknown) => {
      assert.deepEqual(query, { where: { id: 'trigger', threadId: 'thread', userId: 'person',
        role: 'user', deletedAt: null }, select: { metadata: true } })
      return { metadata }
    } },
  } }
  assert.equal(await selectedKelpieDevice(context as never, 'person'), device)
  metadata = { kelpieDeviceId: device }
  assert.equal(await selectedKelpieDevice(context as never, 'person'), undefined)
  metadata = { authorship: PERSON_MESSAGE_AUTHORSHIP, kelpieDeviceId: 'malformed' }
  await assert.rejects(selectedKelpieDevice(context as never, 'person'), /invalid/)
})

test('native snapshot pixels never become base64 prose in model context', () => {
  for (const image of [{ screenshot: { data: 'encoded-pixels' } }, { image: 'encoded-pixels' }]) {
    const result = kelpieResultForModel({ operation: 'snapshot', output: {
      ...image, page: { elements: [{ selector: '#booking', label: 'Reserve' }] },
    } } as never)
    assert.ok(!JSON.stringify(result).includes('encoded-pixels'))
    assert.deepEqual(result.output?.page, { elements: [{ selector: '#booking', label: 'Reserve' }] })
  }
})
