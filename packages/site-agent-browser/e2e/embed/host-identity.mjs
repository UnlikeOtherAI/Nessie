import assert from 'node:assert/strict'

/** The built drop-in must guard both native WebMCP and delayed model actions with current host access. */
export const runHostIdentityJourney = async ({ page, hostOrigin, frameOrigin, setAllowed, setContext }) => {
  const inspect = () => page.evaluate(async () => [...nativeTools.values()]
    .find((tool) => tool.name.endsWith('page_inspect')).execute({}, { signal: new AbortController().signal }))
  setAllowed(true); setContext('a'.repeat(43))
  await page.goto(`${hostOrigin}/sponsored`)
  await page.waitForFunction(() => window.NessieSiteAgent?.frame && nativeTools.size > 0)
  assert.equal(await page.locator('[data-nessie-embed-host]').getAttribute('aria-label'), 'Your Guy')
  const snapshot = await inspect()
  assert.equal(snapshot.status, 'observed')
  const counter = snapshot.value.controls.find((control) => control.name === 'Press counter')
  assert.ok(counter)
  setAllowed(false)
  const denied = await page.evaluate(async (ref) => [...nativeTools.values()]
    .find((tool) => tool.name.endsWith('page_click')).execute({ ref }, { signal: new AbortController().signal }), counter.ref)
  assert.equal(denied.status, 'failed')
  assert.equal(await page.locator('#counter').getAttribute('data-count'), null)
  assert.equal((await inspect()).status, 'failed', 'native inspection cannot outlive host admission')
  setAllowed(true)
  const recovered = await inspect()
  assert.equal(recovered.status, 'observed', 'temporary admission failure can recover')
  const activated = await page.evaluate(async (ref) => [...nativeTools.values()]
    .find((tool) => tool.name.endsWith('page_click')).execute({ ref }, { signal: new AbortController().signal }),
  recovered.value.controls.find((control) => control.name === 'Press counter').ref)
  assert.equal(activated.status, 'dispatched')
  assert.equal(await page.locator('#counter').getAttribute('data-count'), '1',
    'semantic primary activation must reach virtual-press handlers without a mouse-down sequence')
  await page.locator('#counter').evaluate((button) => button.removeAttribute('data-count'))
  const loaded = page.waitForEvent('framenavigated', { predicate: (candidate) => candidate.url().includes('/site-agent/embed/') })
  const launcher = page.locator('[data-nessie-embed-host]')
  const bounds = await launcher.boundingBox()
  assert.ok(bounds && bounds.width >= 80 && bounds.x + bounds.width <= page.viewportSize().width,
    'host container queries must not collapse or clip the launcher')
  await launcher.click()
  const frame = await loaded
  assert.ok(frame)
  await frame.waitForFunction(() => window.__embedFixture)
  await frame.getByRole('button', { name: 'Continue test sign-in' }).click()
  await frame.waitForFunction(() => window.__embedFixture?.connected === true)
  const observed = await frame.evaluate(async () => window.__embedFixture.transport.inspect())
  const bridgeCounter = observed.value.controls.find((control) => control.name === 'Press counter')
  assert.ok(bridgeCounter)
  setAllowed(false)
  const delayedAction = await frame.evaluate(async (ref) => window.__embedFixture.transport
    .execute('page_click', { ref }).catch(() => ({ status: 'failed' })), bridgeCounter.ref)
  assert.notEqual(delayedAction.status, 'dispatched', 'a model action returned after revocation must not dispatch')
  assert.equal(await page.locator('#counter').getAttribute('data-count'), null)
  setAllowed(true)
  setContext('b'.repeat(43))
  assert.equal((await inspect()).status, 'failed')
  await page.waitForFunction(() => !window.NessieSiteAgent && nativeTools.size === 0)
  assert.equal(await page.locator('[data-nessie-embed-host]').count(), 0, 'a new person/session retires the old instance')

  // A loader removed while its external response is pending must never create an orphan assistant.
  let release, requested
  const held = new Promise((resolve) => { release = resolve })
  const arrived = new Promise((resolve) => { requested = resolve })
  const scriptUrl = `${frameOrigin}/api/site-agent/script.js`
  await page.route(scriptUrl, async (route) => { requested(); await held; await route.continue() })
  await page.goto(`${hostOrigin}/sponsored`, { waitUntil: 'domcontentloaded' })
  await arrived
  await page.locator('#sdk').evaluate((script) => script.remove())
  release()
  await page.waitForLoadState('networkidle')
  await page.unroute(scriptUrl)
  assert.equal(await page.evaluate(() => Boolean(window.NessieSiteAgent)), false)
  assert.equal(await page.locator('[data-nessie-embed-host]').count(), 0)
  assert.equal(await page.evaluate(() => nativeTools.size), 0)
}
