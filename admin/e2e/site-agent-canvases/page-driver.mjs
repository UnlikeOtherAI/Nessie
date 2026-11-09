import assert from 'node:assert/strict'

export const inspect = async (page) => {
  await page.locator('[data-ready], [data-testid="workflow-canvas"], [data-testid="workflow-designer-unavailable"]').first().waitFor()
  return page.evaluate(async () => {
  for (let attempt = 0; attempt < 8; attempt++) {
    const snapshot = await window.__siteAgentCanvasTools.inspect()
    if (snapshot.status === 'observed' && (snapshot.value.capabilityStatus === 'ready'
      || (snapshot.value.capabilityStatus === 'truncated' && snapshot.value.capabilities.some(tool => tool.scope)))) return snapshot.value
    await new Promise((done) => setTimeout(done, 50))
  }
  throw new Error('current_capability_index_not_ready')
  })
}
export const invoke = async (page, name, args = {}) => {
  const snapshot = await inspect(page)
  const capability = snapshot.capabilities.find((candidate) => candidate.name === name)
  assert.ok(capability, `Missing ${name}`)
  const result = await page.evaluate(([ref, capabilityFingerprint, arguments_]) =>
    window.__siteAgentCanvasTools.execute('page_tool_execute', { ref, capabilityFingerprint, arguments: arguments_ }),
  [capability.ref, snapshot.capabilityFingerprint, args])
  assert.equal(result.status, 'dispatched', `${name}: ${JSON.stringify(result)}`)
  await page.waitForTimeout(100)
  return result.value
}
export const semantic = async (page, name) => {
  const result = await invoke(page, name)
  assert.equal(result.status, 'observed')
  return result
}
export const clickObserved = async (page, role, name) => {
  const snapshot = await inspect(page)
  const matches = snapshot.controls.filter((control) =>
    control.role === role && control.name === name && !control.disabled)
  assert.equal(matches.length, 1, `Expected one observed ${role}: ${name}`)
  const result = await page.evaluate((ref) => window.__siteAgentCanvasTools.execute('page_click', { ref }), matches[0].ref)
  assert.equal(result.status, 'dispatched', JSON.stringify(result))
}
export const dispatched = (value) => assert.equal(value.status, 'dispatched', JSON.stringify(value))
export const fixtureState = (page) => page.evaluate(() => window.__canvasFixture)
