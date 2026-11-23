import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  canonicalCapabilityJson, siteAgentCapabilitiesFit, WebMcpCapabilityIndex, type RegisteredPageTool,
} from '../src/capability-index.js'
import { PAGE_TOOL_DESCRIPTORS } from '../src/page-tools.js'
import { SITE_AGENT_INPUT_SUPPORT, SITE_AGENT_FILL_TYPES, siteAgentInputOperations } from '../src/control-support.js'

const setup = () => {
  const view = {} as Window
  const context = Object.assign(new EventTarget(), {
    getTools: async () => definitions,
    executeTool: async (_tool: RegisteredPageTool, input: Record<string, unknown>) => {
      calls++; return JSON.stringify(input)
    },
  })
  const tool = (schema: Record<string, unknown> = { type: 'object', additionalProperties: false }): RegisteredPageTool => ({
    name: 'record_update', description: 'Update the current visible record.', inputSchema: schema,
    window: view, origin: 'https://example.test',
  })
  let definitions = [tool()]
  let changes = 0
  let calls = 0
  const document = { modelContext: context, defaultView: view, location: { origin: 'https://example.test' } } as unknown as Document
  const index = new WebMcpCapabilityIndex(document, () => { changes++ })
  return { context, index, tool, set: (tools: RegisteredPageTool[]) => { definitions = tools },
    changes: () => changes, calls: () => calls }
}

test('the complete native schema is indexed ephemerally and fingerprints are independent of property order and refs', async () => {
  const f = setup()
  f.set([f.tool({ type: 'object', required: ['name'], properties: { name: { type: 'string', maxLength: 20 } } })])
  const first = await f.index.inspect([], PAGE_TOOL_DESCRIPTORS)
  assert.equal(first.capabilityStatus, 'ready')
  assert.match(first.capabilityFingerprint, /^[a-f0-9]{64}$/)
  assert.deepEqual(first.capabilities[0]?.inputSchema, {
    type: 'object', required: ['name'], properties: { name: { type: 'string', maxLength: 20 } },
  })
  f.set([f.tool({ properties: { name: { maxLength: 20, type: 'string' } }, required: ['name'], type: 'object' })])
  const next = await f.index.inspect([], PAGE_TOOL_DESCRIPTORS)
  assert.equal(next.capabilityFingerprint, first.capabilityFingerprint)
  assert.notEqual(next.capabilities[0]?.ref, first.capabilities[0]?.ref)
  assert.deepEqual(await f.index.execute(first.capabilities[0]!.ref, first.capabilityFingerprint, { name: 'Draft' }),
    { status: 'failed', error: 'stale_capability' })
  assert.equal((await f.index.execute(next.capabilities[0]!.ref, next.capabilityFingerprint, { name: 'Draft' })).status, 'dispatched')
  assert.equal(f.calls(), 1)
  f.index.dispose()
})

test('registration and unregistration events retire old leases before asynchronous refresh, including identical schemas', async () => {
  const f = setup()
  const first = await f.index.inspect([], PAGE_TOOL_DESCRIPTORS)
  f.context.dispatchEvent(new Event('toolchange'))
  assert.equal(f.changes(), 1)
  assert.deepEqual(await f.index.execute(first.capabilities[0]!.ref, first.capabilityFingerprint, {}),
    { status: 'failed', error: 'stale_capability' })
  const next = await f.index.inspect([], PAGE_TOOL_DESCRIPTORS)
  assert.equal(next.capabilityFingerprint, first.capabilityFingerprint)
  f.set([]); f.context.dispatchEvent(new Event('toolchange'))
  const removed = await f.index.inspect([], PAGE_TOOL_DESCRIPTORS)
  assert.equal(removed.capabilities.length, 0)
  assert.notEqual(removed.capabilityFingerprint, next.capabilityFingerprint)
  assert.equal(f.calls(), 0)
  f.index.dispose(); f.context.dispatchEvent(new Event('toolchange'))
  assert.equal(f.changes(), 2, 'disposal removes the native listener')
})

test('execution reconciles definitions even before a queued native change event and validates arguments without eval', async () => {
  const f = setup()
  const first = await f.index.inspect([], PAGE_TOOL_DESCRIPTORS)
  f.set([f.tool({ type: 'object', required: ['name'], properties: { name: { type: 'string' } }, additionalProperties: false })])
  assert.deepEqual(await f.index.execute(first.capabilities[0]!.ref, first.capabilityFingerprint, {}),
    { status: 'failed', error: 'stale_capability' })
  const next = await f.index.inspect([], PAGE_TOOL_DESCRIPTORS)
  assert.deepEqual(await f.index.execute(next.capabilities[0]!.ref, next.capabilityFingerprint, { name: 7 }),
    { status: 'failed', error: 'invalid_arguments' })
  assert.equal(f.calls(), 0)
  f.index.dispose()
})

test('the index excludes descendant, other-origin and SDK-owned tools instead of gaining broader authority', async () => {
  const f = setup()
  f.set([f.tool(), { ...f.tool(), name: 'child', window: {} as Window },
    { ...f.tool(), name: 'other', origin: 'https://other.test' },
    { ...f.tool(), name: 'nessie_site_agent.page_inspect' }])
  const snapshot = await f.index.inspect([], PAGE_TOOL_DESCRIPTORS)
  assert.deepEqual(snapshot.capabilities.map(({ name }) => name), ['record_update'])
  f.index.dispose()
})

test('truncated, unavailable and incomplete indexes are explicit, empty and ineligible for execution', async () => {
  const f = setup()
  f.set(Array.from({ length: 65 }, (_, index) => ({ ...f.tool(), name: `tool_${index}` })))
  const truncated = await f.index.inspect([], PAGE_TOOL_DESCRIPTORS)
  assert.equal(truncated.capabilityStatus, 'truncated'); assert.deepEqual(truncated.capabilities, [])
  f.context.getTools = async () => { throw new Error('PRIVATE_ERROR_SENTINEL') }
  const unavailable = await f.index.inspect([], PAGE_TOOL_DESCRIPTORS)
  assert.equal(unavailable.capabilityStatus, 'unavailable'); assert.deepEqual(unavailable.capabilities, [])
  assert.ok(!JSON.stringify(unavailable).includes('PRIVATE_ERROR_SENTINEL'))
  f.context.getTools = async () => []
  assert.equal((await f.index.inspect([], PAGE_TOOL_DESCRIPTORS, false)).capabilityStatus, 'truncated')
  f.index.dispose()
})

test('the exported measure answers as the index does for every limit an owner can cross', async () => {
  const sized = (length: number) => ({ type: 'object', properties: { text: { type: 'string', description: 'x'.repeat(length) } } })
  const cases = [
    { tools: [{ name: 'fits', description: 'Fits.', inputSchema: sized(7_800) }], expected: 'ready' },
    { tools: [{ name: 'wide', description: 'Too wide.', inputSchema: sized(8_000) }], expected: 'truncated' },
    { tools: Array.from({ length: 65 }, (_, index) => ({ name: `tool_${index}`, description: 'One.' })), expected: 'truncated' },
    { tools: Array.from({ length: 5 }, (_, index) => ({ name: `big_${index}`, description: 'Big.', inputSchema: sized(7_000) })),
      expected: 'truncated' },
  ] as const
  for (const { tools, expected } of cases) {
    assert.equal(siteAgentCapabilitiesFit(tools), expected)
    const f = setup()
    f.set(tools.map((tool) => ({ ...f.tool(), ...tool })))
    assert.equal((await f.index.inspect([], PAGE_TOOL_DESCRIPTORS)).capabilityStatus, expected)
    f.index.dispose()
  }
  assert.equal(siteAgentCapabilitiesFit([{ name: 'long', description: 'x'.repeat(501) }]), 'invalid')
})

test('a partial page observation cannot execute an unscoped native tool', async () => {
  const f = setup()
  const snapshot = await f.index.inspect([], PAGE_TOOL_DESCRIPTORS, false)
  assert.equal(snapshot.capabilityStatus, 'truncated')
  assert.equal(snapshot.capabilities.length, 1)
  assert.deepEqual(await f.index.execute(snapshot.capabilities[0]!.ref, snapshot.capabilityFingerprint, {}),
    { status: 'failed', error: 'stale_capability' })
  assert.equal(f.calls(), 0)
  f.index.dispose()
})

test('structural control support changes the fingerprint without hashing private labels, values, URLs, or refs', async () => {
  const f = setup()
  const controls = [{ ref: 'r1', role: 'textbox', type: 'text', operations: ['fill' as const], name: 'PRIVATE_A', disabled: false }]
  const first = await f.index.inspect(controls, PAGE_TOOL_DESCRIPTORS)
  const renamed = await f.index.inspect([{ ...controls[0]!, ref: 'r2', name: 'PRIVATE_B' }], PAGE_TOOL_DESCRIPTORS)
  assert.equal(first.capabilityFingerprint, renamed.capabilityFingerprint)
  const moreRows = await f.index.inspect([...controls, { ...controls[0]!, ref: 'another-row' }], PAGE_TOOL_DESCRIPTORS)
  assert.equal(first.capabilityFingerprint, moreRows.capabilityFingerprint, 'row multiplicity is data, not functionality')
  const changed = await f.index.inspect([{ ...controls[0]!, type: 'date' }], PAGE_TOOL_DESCRIPTORS)
  assert.notEqual(changed.capabilityFingerprint, first.capabilityFingerprint)
  const gestures = await f.index.inspect([{ ...controls[0]!, gestures: ['primary', 'context'] }], PAGE_TOOL_DESCRIPTORS)
  assert.notEqual(gestures.capabilityFingerprint, first.capabilityFingerprint)
  const modifiers = await f.index.inspect([{ ...controls[0]!, modifiers: ['shift', 'control'] }], PAGE_TOOL_DESCRIPTORS)
  assert.notEqual(modifiers.capabilityFingerprint, first.capabilityFingerprint)
  f.index.dispose()
})

test('the support inventory classifies every standard input type and matches executable fill operations', () => {
  const types = ['button', 'checkbox', 'color', 'date', 'datetime-local', 'email', 'file', 'hidden', 'image', 'month',
    'number', 'password', 'radio', 'range', 'reset', 'search', 'submit', 'tel', 'text', 'time', 'url', 'week']
  assert.deepEqual(Object.keys(SITE_AGENT_INPUT_SUPPORT).sort(), types.sort())
  for (const type of types) assert.equal(SITE_AGENT_FILL_TYPES.has(type), siteAgentInputOperations(type).includes('fill'))
  assert.deepEqual(siteAgentInputOperations('file'), [])
  assert.throws(() => canonicalCapabilityJson({ deep: Array.from({ length: 1 }, () => undefined) }))
})
