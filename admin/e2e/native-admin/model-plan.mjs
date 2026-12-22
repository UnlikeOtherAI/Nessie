import assert from 'node:assert/strict'
import { planSettings } from './model-profiles.mjs'

export async function checkModelPlan({ fixtures, page, base, tap, visible, notice }) {
  const address = base + '/admin/advanced/models'
  const plan = planSettings()
  const requests = []
  const writes = []
  const reply = (route, data) => route.fulfill({ json: { data } })
  await page.route('**/api/v1/inference/tier-plan', route => {
    const request = route.request()
    requests.push(request.method())
    if (request.method() === 'PUT') {
      const body = request.postDataJSON()
      writes.push(body.value)
      Object.assign(plan, body, { saved: true })
    }
    return reply(route, plan)
  })
  const tests = []
  await page.route('**/api/v1/inference/models/test', route => {
    tests.push(route.request().postDataJSON())
    return reply(route, { ok: true, latencyMs: 250, reply: 'Test fixture' })
  })
  await page.route('**/api/v1/inference/model-prices', route => reply(route, {
    expiresAt: '2030-01-01T00:00:00Z', paymentCollectionEnabled: false, models: [],
  }))
  fixtures.access.operator = false
  await page.goto(address)
  await visible('denied')
  assert.deepEqual(requests, [])
  fixtures.access.operator = true
  await page.goto(address)
  await tap('high')
  await tap('models', JSON.stringify(['studio', 'proof']))
  await notice('standard')
  const saved = () => page.waitForFunction(() => window.probe.screen.sheet.items.some(
    row => row.id === 'saving' && row.label === 'Saved'))
  await saved()
  assert.equal(writes.at(-1).ladders.global[0].model, 'proof')
  await tap('standard', 'max')
  await page.waitForFunction(() => window.probe.screen.sheet.items.some(
    row => row.id === 'deep' && row.choices.length === 1))
  await saved()
  assert.equal(writes.at(-1).ladders.global[0].effort, 'max')
  assert.deepEqual(writes.at(-1).ladders.eu, [])
  await tap('close')
  await tap('tabs', 'eu')
  await visible('place')
  await tap('tabs', 'models')
  await visible('payments')
  await tap('model-0')
  await notice('estimate')
  assert.deepEqual(tests, [])
  await tap('close')
  await tap('test-0')
  await visible('result-0')
  assert.deepEqual(tests, [{ provider: 'studio', model: 'proof' }])
}
