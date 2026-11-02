import assert from 'node:assert/strict'
import test from 'node:test'
import { createLearningPage } from '../src/learning-page.js'
import type { PageTools } from '../src/page-tools.js'

const fixture = () => {
  const element = {} as Element
  const caller = new AbortController()
  const lifetime = new AbortController()
  let key: string | null = 'products'
  let actual = element
  let dispatches = 0
  let beforeDispatch = () => undefined
  const tools: Pick<PageTools, 'inspect' | 'execute' | 'resolveControl'> = {
    inspect: async () => ({ status: 'observed', value: {
      controls: [{ ref: 'current' }, { ref: 'missing' }], truncated: true, gaps: ['scan_limit'],
      capabilityFingerprint: 'a'.repeat(64),
    } }),
    resolveControl: (ref) => ref === 'current' ? actual : null,
    execute: async (name, args, signal, allowed) => {
      assert.equal(name, 'page_click')
      assert.deepEqual(args, { ref: 'current' }, 'learning cannot pass modifiers or alternate gestures')
      await Promise.resolve()
      beforeDispatch()
      if (signal?.aborted || !allowed?.(actual)) return { status: 'failed', error: 'activation_forbidden' }
      dispatches++
      return { status: 'dispatched' }
    },
  }
  return { caller, lifetime, element, tools, classify: () => key,
    changeKey: (next: string | null) => { key = next },
    replace: () => { actual = {} as Element },
    before: (callback: () => undefined) => { beforeDispatch = callback },
    dispatches: () => dispatches }
}

test('learning retains approved targets and reports incomplete discovery without raw page content', async () => {
  const f = fixture()
  const page = createLearningPage(f.tools, { classify: f.classify, signal: f.caller.signal }, f.lifetime.signal)
  assert.deepEqual(await page.inspect(), { status: 'observed', targets: [{ ref: 'current', key: 'products' }],
    truncated: true, unreviewedLinks: 0, gaps: ['scan_limit'], capabilityFingerprint: 'a'.repeat(64) })
  assert.equal((await page.click('missing')).status, 'failed')
  assert.equal((await page.click('current')).status, 'dispatched')
  assert.equal(f.dispatches(), 1)
})

for (const change of ['destination', 'element', 'stop', 'caller', 'lifetime'] as const) {
  test(`learning refuses a ${change} change after asynchronous preparation`, async () => {
    const f = fixture()
    const page = createLearningPage(f.tools, { classify: f.classify, signal: f.caller.signal }, f.lifetime.signal)
    await page.inspect()
    f.before(() => {
      if (change === 'destination') f.changeKey('logout')
      if (change === 'element') f.replace()
      if (change === 'stop') page.stop()
      if (change === 'caller') f.caller.abort()
      if (change === 'lifetime') f.lifetime.abort()
      return undefined
    })
    assert.equal((await page.click('current')).status, 'failed')
    assert.equal(f.dispatches(), 0)
  })
}
