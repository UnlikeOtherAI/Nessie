import assert from 'node:assert/strict'
import test from 'node:test'
import { reviewBrowserAction } from '../src/run/browser-cloud/boundary-review.js'

const page = { url: 'https://shop.example/orders', title: 'Orders', truncated: false,
  nodes: [{ nodeId: 1, role: 'button', name: 'Buy now', value: 'private value' }] }

test('the independent reviewer receives only page facts and no field values', async () => {
  assert.equal(await reviewBrowserAction(page, 1, async (input) => {
    assert.equal(JSON.stringify(input).includes('private value'), false)
    assert.equal(input.role, 'button')
    assert.equal(input.name, 'Buy now')
    return 'could_commit'
  }), false)
})

test('uncertainty, failure and absence refuse; only reads permits', async () => {
  assert.equal(await reviewBrowserAction(page, 1, undefined), false)
  assert.equal(await reviewBrowserAction(page, 1, async () => { throw new Error('offline') }), false)
  assert.equal(await reviewBrowserAction(page, 1, async () => 'reads'), true)
})
