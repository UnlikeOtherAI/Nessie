import assert from 'node:assert/strict'

/**
 * A host that loads only the drop-in script offers its own function through the handle,
 * the protected frame finds and runs it, and unregistering or disposing takes it away.
 * The page has no native `document.modelContext`, as in browsers without WebMCP.
 */
export const runHostCapabilitiesJourney = async ({ context, hostOrigin }) => {
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${hostOrigin}/plain-host`)
  await page.waitForFunction(() => window.NessieSiteAgent?.frame)
  assert.equal(await page.evaluate(() => 'modelContext' in document), false)
  const loaded = page.waitForEvent('framenavigated', {
    predicate: (candidate) => candidate.url().includes('/site-agent/embed/'),
  })
  await page.evaluate(() => window.NessieSiteAgent.open())
  const frame = await loaded
  await frame.getByRole('button', { name: 'Continue test sign-in' }).click()
  await frame.waitForFunction(() => window.__embedFixture?.connected === true)
  await page.evaluate(() => {
    window.__stockCalls = []
    window.__unregisterStock = window.NessieSiteAgent.registerCapabilities(document.body, [{
      name: 'stock_levels',
      description: 'Current stock of the items in one warehouse.',
      inputSchema: { type: 'object', required: ['warehouse'], additionalProperties: false,
        properties: { warehouse: { type: 'string', maxLength: 40 } } },
      annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
      execute: async (input) => { window.__stockCalls.push(input); return JSON.stringify({ flour: '2.5 kg' }) },
    }])
  })
  const inspect = () => frame.evaluate(async () => window.__embedFixture.transport.inspect())
  let snapshot = await inspect()
  const capability = snapshot.value.capabilities.find((item) => item.name === 'stock_levels')
  assert.ok(capability, 'a capability registered through the handle is indexed')
  assert.equal(capability.annotations.readOnlyHint, true)
  const result = await frame.evaluate(({ ref, fingerprint }) => window.__embedFixture.transport.execute(
    'page_tool_execute', { ref, capabilityFingerprint: fingerprint, arguments: { warehouse: 'Kitchen' } },
  ), { ref: capability.ref, fingerprint: snapshot.value.capabilityFingerprint })
  assert.equal(result.status, 'dispatched')
  assert.deepEqual(await page.evaluate(() => window.__stockCalls), [{ warehouse: 'Kitchen' }])
  const refused = await frame.evaluate(({ ref, fingerprint }) => window.__embedFixture.transport.execute(
    'page_tool_execute', { ref, capabilityFingerprint: fingerprint, arguments: { warehouse: 7 } },
  ), { ref: capability.ref, fingerprint: snapshot.value.capabilityFingerprint })
  assert.notEqual(refused.status, 'dispatched', 'arguments are validated against the registered schema')
  assert.equal(await page.evaluate(() => window.__stockCalls.length), 1)
  await page.evaluate(() => window.__unregisterStock())
  snapshot = await inspect()
  assert.equal(snapshot.value.capabilities.some((item) => item.name === 'stock_levels'), false)
  await page.evaluate(() => {
    const handle = window.NessieSiteAgent
    handle.registerCapabilities(document.body, [{
      name: 'stock_levels', description: 'Registered once more, then dropped by dispose.',
      inputSchema: { type: 'object' }, execute: async () => 'ok',
    }])
    handle.dispose()
    window.__afterDispose = handle.registerCapabilities(document.body, [])
  })
  assert.equal(await page.evaluate(() => typeof window.__afterDispose), 'function')
  assert.equal(await page.evaluate(() => window.NessieSiteAgent), undefined)
  assert.deepEqual(errors, [])
  await page.close()
}
