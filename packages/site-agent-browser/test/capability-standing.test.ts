import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WebMcpCapabilityIndex } from '../src/capability-index.js'
import { registerSiteAgentCapabilities, type SiteAgentCapabilityDefinition } from '../src/capability-registry.js'
import { PAGE_TOOL_DESCRIPTORS } from '../src/page-tools.js'

// The observer's visibility rules ask these constructors; Node has no DOM of its own.
for (const name of ['HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLElement']) {
  Object.assign(globalThis, { [name]: (globalThis as Record<string, unknown>)[name] ?? class {} })
}

const setup = (definition: Partial<SiteAgentCapabilityDefinition> = {}) => {
  const view = { getComputedStyle: () => ({ visibility: 'visible', display: 'block', opacity: '1' }) }
  const document = Object.assign(new EventTarget(), { defaultView: view }) as unknown as Document
  const element = { isConnected: true, ownerDocument: document, parentElement: null, matches: () => false,
    closest: () => null, getClientRects: () => [{}], getAttribute: (name: string) => name === 'aria-label' ? 'Guide' : null }
  const root = element as unknown as HTMLElement
  let calls = 0
  const page = { epoch: 'first' }
  const index = new WebMcpCapabilityIndex(document, () => undefined,
    () => [{ contains: () => true } as unknown as Element], () => page.epoch)
  const owned: SiteAgentCapabilityDefinition = { name: 'page_guide', description: 'Read the written guide.',
    inputSchema: { type: 'object', additionalProperties: false },
    annotations: { readOnlyHint: true, consequentialHint: false, untrustedContentHint: true },
    pageIndependent: true, execute: () => { calls++; return { guide: 'words' } }, ...definition }
  const dispose = registerSiteAgentCapabilities(root, [owned])
  const inspect = async () => {
    const snapshot = await index.inspect([], PAGE_TOOL_DESCRIPTORS)
    return { ref: snapshot.capabilities[0]!.ref, fingerprint: snapshot.capabilityFingerprint }
  }
  return { index, element, root, page, dispose, inspect, calls: () => calls }
}
const stale = { status: 'failed', error: 'stale_capability' }

test('a page redraw keeps a read-only page-independent function callable, once per observation', async () => {
  const f = setup()
  const seen = await f.inspect()
  f.index.invalidate()
  const retained = f.index.retain(seen.ref, seen.fingerprint)
  f.index.invalidateInteraction()
  assert.equal(retained?.(), true)
  assert.deepEqual(await f.index.execute(seen.ref, seen.fingerprint, {}),
    { status: 'dispatched', value: { guide: 'words' } })
  assert.deepEqual(await f.index.execute(seen.ref, seen.fingerprint, {}), stale)
  assert.equal(f.calls(), 1)
  f.index.dispose()
})

test('every other function still loses its reference to a page redraw', async () => {
  for (const definition of [{ pageIndependent: false },
    { annotations: { readOnlyHint: false, consequentialHint: false, untrustedContentHint: true } }]) {
    const f = setup(definition)
    const seen = await f.inspect()
    f.index.invalidate()
    assert.equal(f.index.retain(seen.ref, seen.fingerprint), null)
    assert.deepEqual(await f.index.execute(seen.ref, seen.fingerprint, {}), stale)
    assert.equal(f.calls(), 0)
    f.index.dispose()
  }
})

test('arguments, the observed version, a new page, a registry change and a departed owner still refuse', async () => {
  const f = setup()
  let seen = await f.inspect()
  assert.deepEqual(await f.index.execute(seen.ref, seen.fingerprint, { extra: true }),
    { status: 'failed', error: 'invalid_arguments' })
  assert.deepEqual(await f.index.execute(seen.ref, 'a'.repeat(64), {}), stale)
  seen = await f.inspect()
  f.page.epoch = 'second'
  f.index.invalidate()
  assert.equal(f.index.retain(seen.ref, seen.fingerprint), null)
  assert.deepEqual(await f.index.execute(seen.ref, seen.fingerprint, {}), stale)
  seen = await f.inspect()
  f.element.getClientRects = () => []
  f.index.invalidate()
  assert.deepEqual(await f.index.execute(seen.ref, seen.fingerprint, {}), stale)
  f.element.getClientRects = () => [{}]
  seen = await f.inspect()
  const other = registerSiteAgentCapabilities(f.root, [])
  assert.deepEqual(await f.index.execute(seen.ref, seen.fingerprint, {}), stale)
  other()
  seen = await f.inspect()
  f.dispose()
  assert.deepEqual(await f.index.execute(seen.ref, seen.fingerprint, {}), stale)
  assert.equal(f.calls(), 0)
  f.index.dispose()
})
