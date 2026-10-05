import assert from 'node:assert/strict'
import test from 'node:test'
import { cacheBrowserBoundaryReviewer, reviewBrowserAction } from '../src/run/browser-cloud/boundary-review.js'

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


test('same-labelled controls on changed pages never reuse an allowed verdict', async () => {
  let reviews = 0
  const reviewer = cacheBrowserBoundaryReviewer(async (input) => {
    reviews += 1
    return input.title === 'Orders' ? 'reads' : 'could_commit'
  })
  const facts = { url: 'https://shop.example/orders', title: 'Orders', role: 'button', name: 'Continue', labels: [] }
  assert.equal(await reviewer(facts), 'reads')
  assert.equal(await reviewer(facts), 'reads')
  assert.equal(reviews, 1)
  assert.equal(await reviewer({ ...facts, title: 'Pay now' }), 'could_commit')
  assert.equal(reviews, 2)
})

test('reviewer facts are bounded before crossing the provider boundary', async () => {
  await reviewBrowserAction({ ...page, title: 't'.repeat(10000), url: 'u'.repeat(10000),
    nodes: Array.from({ length: 200 }, (_, nodeId) => ({ nodeId, role: 'r'.repeat(1000),
      name: 'n'.repeat(1000), value: 'never sent' })) }, 1, async (input) => {
    assert.ok(JSON.stringify(input).length < 3500)
    assert.equal(input.labels.length, 12)
    assert.equal(input.name.length, 256)
    return 'reads'
  })
})
