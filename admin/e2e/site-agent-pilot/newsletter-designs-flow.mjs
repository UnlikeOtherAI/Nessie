import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
  + "connect-src 'self'; img-src 'self' data: blob:; font-src 'self'; frame-src 'self' blob:; worker-src 'self' blob:"

const LOGO = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

/** The actual design store and brand panel, their page tools driven through the native-absent SDK registry. */
export const verifyNewsletterDesignsFlow = async ({ browser, directory, width, origin }) => {
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
  await context.route('**/e2e/site-agent-pilot/newsletter-designs.html', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': CSP } })
  })
  // The practice team's logo: the fixture has no API to relay it from.
  await context.route('**/api/v1/identity/team/avatar*', (route) => route.fulfill({ status: 200, contentType: 'image/png',
    body: Buffer.from(LOGO, 'base64') }))
  const page = await context.newPage()
  const errors = []
  const navigations = []
  const failed = []
  page.on('response', (response) => {
    if (response.status() >= 400 && failed.length < 20) failed.push(`${response.status()} ${response.url().slice(0, 300)}`)
  })
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame() && navigations.length < 20) navigations.push(frame.url().slice(0, 300))
  })
  page.on('pageerror', (error) => { if (errors.length < 20) errors.push(error.message.slice(0, 500)) })
  page.on('console', (message) => {
    if (message.type() === 'error' && errors.length < 20) errors.push(message.text().slice(0, 500))
  })
  const fixture = (name, ...args) => page.evaluate(([name, args]) =>
    window.__newsletterDesignsFixture[name](...args), [name, args])
  // The registry's inspect is asynchronous, so it is polled from here rather than inside waitForFunction.
  const until = async (check, what) => {
    const started = Date.now()
    while (!await check()) {
      if (Date.now() - started > 30_000) throw new Error(`Timed out waiting for ${what}`)
      await page.waitForTimeout(100)
    }
  }
  const capabilities = async () => (await fixture('inspect')).value?.capabilities?.map((item) => item.name) ?? []
  // Inspect the registry and dispatch in one browser task, as the builder's journey does.
  const action = (name, args = {}) => page.evaluate(async ({ name, args }) => {
    const fixture = window.__newsletterDesignsFixture
    const inventory = await fixture.inspect()
    if (inventory.status !== 'observed') return { status: 'failed', error: inventory.error ?? 'page_unavailable' }
    const tool = inventory.value.capabilities.find((item) => item.name === name)
    if (!tool) return { status: 'failed', error: `capability_unavailable:${name}` }
    return fixture.execute({ ref: tool.ref, capabilityFingerprint: inventory.value.capabilityFingerprint,
      arguments: args })
  }, { name, args })
  const run = async (name, args = {}) => {
    const result = await action(name, args)
    assert.equal(result.status, 'dispatched', JSON.stringify(result))
    return result.value
  }
  const observe = async (prefix) => {
    const value = await run(`${prefix}_inspect`)
    assert.ok(value.observation, JSON.stringify(value))
    return value
  }
  const screenshot = (name, options = {}) => page.screenshot({
    path: resolve(directory, `newsletter-designs-${name}-${width}.png`), animations: 'disabled', ...options })
  const waitForWrite = (expected) => page.waitForFunction((expected) => window.__newsletterDesignsFixture.writes()
    .some((write) => JSON.stringify(write) === expected), JSON.stringify(expected))
  try {
    assert.equal((await page.goto(`${origin}/e2e/site-agent-pilot/newsletter-designs.html`))?.status(), 200)
    await page.waitForFunction(() => Boolean(window.__newsletterDesignsFixture))
    await until(async () => (await capabilities()).includes('newsletter_designs_inspect'), 'design store page tools')
    assert.equal((await capabilities()).filter((name) => name.startsWith('newsletter_designs_')).length, 8)
    await page.getByRole('searchbox').waitFor()
    let store = await observe('newsletter_designs')
    for (let attempt = 0; store.step === 'loading' && attempt < 50; attempt += 1) {
      await page.waitForTimeout(100)
      store = await observe('newsletter_designs')
    }
    assert.equal(store.step, 'designs', JSON.stringify(store))
    assert.equal(store.designs.length, 24)
    assert.equal(store.truncated, true)

    assert.equal((await run('newsletter_designs_filter', { observation: store.observation, kind: 'event' })).status,
      'filtered')
    store = await observe('newsletter_designs')
    assert.ok(store.designs.length > 0 && store.designs.length < 24, JSON.stringify(store.designs.map((d) => d.id)))
    assert.equal(store.kind, 'event')
    await screenshot('filtered')

    // Czech, without its accents, through the search box's own state.
    await run('newsletter_designs_filter', { observation: store.observation, kind: 'all', search: 'pozvanka' })
    store = await observe('newsletter_designs')
    assert.ok(store.designs.some((card) => card.id === 'event-invite'), JSON.stringify(store.designs))
    assert.equal(await page.getByRole('searchbox').inputValue(), 'pozvanka')
    await screenshot('search')

    assert.equal((await run('newsletter_designs_pictures', { observation: store.observation, pictures: 'food' })).status,
      'pictures_chosen')
    await waitForWrite({ brand: { industry: 'food' } })
    await page.locator('[role="radio"][aria-checked="true"]').filter({ hasText: 'Food and drink' }).first().waitFor()

    store = await observe('newsletter_designs')
    const card = store.designs.find((entry) => entry.id === 'event-invite')
    assert.equal((await run('newsletter_designs_open', { observation: store.observation, design: card.ref })).status,
      'opened')
    store = await observe('newsletter_designs')
    assert.equal(store.step, 'design')
    assert.equal(store.design.id, 'event-invite')
    const palette = store.design.colourSchemes[2].id
    const stale = await run('newsletter_designs_choose', { observation: store.observation, palette: 'no-such-scheme' })
    assert.equal(stale.reason, 'newsletter_designs_unknown_colour_scheme', JSON.stringify(stale))
    store = await observe('newsletter_designs')
    assert.equal((await run('newsletter_designs_choose', { observation: store.observation, palette, fonts: 1 })).status,
      'chosen')
    await page.getByRole('radio', { name: 'Colour scheme 3', exact: true }).and(page.locator('[aria-checked="true"]'))
      .waitFor()
    assert.equal(await page.getByRole('radiogroup', { name: 'Fonts' }).getByRole('radio').nth(1)
      .getAttribute('aria-checked'), 'true')
    store = await observe('newsletter_designs')
    if (width >= 768) {
      assert.deepEqual(store.design.widths, ['desktop', 'phone'])
      assert.equal((await run('newsletter_designs_width', { observation: store.observation, width: 'phone' })).status,
        'width_changed')
      await page.getByRole('radio', { name: 'Phone', exact: true }).and(page.locator('[aria-checked="true"]')).waitFor()
    } else {
      assert.deepEqual(store.design.widths, [])
      const refused = await run('newsletter_designs_width', { observation: store.observation, width: 'desktop' })
      assert.equal(refused.reason, 'newsletter_designs_width_unavailable', JSON.stringify(refused))
    }
    await page.waitForTimeout(300)
    await screenshot('design')
    store = await observe('newsletter_designs')
    assert.equal((await run('newsletter_designs_use', { observation: store.observation })).status, 'used')
    const used = await fixture('used')
    assert.deepEqual(used.map(({ id, choice }) => ({ id, choice })),
      [{ id: 'event-invite', choice: { fonts: 1, palette, pictures: 'food' } }])

    // The brand panel, where the store's trade landed.
    await until(async () => (await capabilities()).includes('newsletter_brand_inspect'), 'brand page tools')
    assert.equal((await capabilities()).filter((name) => name.startsWith('newsletter_brand_')).length, 5)
    let brand = await observe('newsletter_brand')
    assert.equal(brand.trade, 'food')
    assert.deepEqual(brand.places.find((entry) => entry.place === 'hero-1'), { place: 'hero-1', own: true })
    assert.equal((await run('newsletter_brand_trade', { observation: brand.observation, trade: 'events' })).status, 'saved')
    await waitForWrite({ brand: { industry: 'events' } })
    assert.equal(await page.getByRole('combobox', { name: 'Your trade' }).inputValue(), 'events')
    brand = await observe('newsletter_brand')
    const pages = [{ network: 'website', url: 'https://example.invalid/home' },
      { network: 'instagram', url: 'https://instagram.example/practice-two' }]
    const refused = await run('newsletter_brand_pages', { observation: brand.observation,
      pages: [{ network: 'website', url: 'ftp://example.invalid' }] })
    assert.equal(refused.reason, 'newsletter_brand_invalid_address', JSON.stringify(refused))
    brand = await observe('newsletter_brand')
    assert.equal((await run('newsletter_brand_pages', { observation: brand.observation, pages })).status, 'saved')
    await waitForWrite({ brand: { socialLinks: pages } })
    assert.equal(await page.getByRole('textbox', { name: 'Address of your Instagram page' }).inputValue(),
      'https://instagram.example/practice-two')
    brand = await observe('newsletter_brand')
    assert.equal((await run('newsletter_brand_clear_picture', { observation: brand.observation, place: 'hero-1' }))
      .status, 'saved')
    await waitForWrite({ brand: { ownPictures: {} } })
    brand = await observe('newsletter_brand')
    assert.equal(brand.places.find((entry) => entry.place === 'hero-1').own, false)
    await page.waitForTimeout(300)
    await screenshot('brand')
    assert.equal((await run('newsletter_brand_open_picker', { observation: brand.observation, place: 'item-1' }))
      .status, 'picker_open')
    await page.getByRole('dialog').waitFor()
    await page.waitForTimeout(300)
    await screenshot('picker')
    // The panel waits behind the picker; choosing stays with the picker's own controls.
    assert.equal((await capabilities()).some((name) => name === 'newsletter_brand_trade'), false)
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'detached' })

    // Card choices — a label drawn around a visually hidden radio — pressed through the generic page tools as an
    // agent presses them: New campaign's starting points, and a signup form's look.
    await fixture('show', 'choices')
    await page.getByRole('radio', { name: 'Classic' }).waitFor({ state: 'attached' })
    await page.waitForTimeout(300)
    await screenshot('choices-unpressed', { fullPage: true })
    const press = (name) => page.evaluate(async (name) => {
      const fixture = window.__newsletterDesignsFixture
      const seen = await fixture.act('page_inspect', {})
      const control = seen.value?.controls?.find((entry) => entry.name.includes(name))
      if (!control) return { status: 'missing', names: seen.value?.controls?.map((entry) => entry.name) }
      return { ...await fixture.act('page_click', { ref: control.ref }), role: control.role }
    }, name)
    const chooseFrom = (name, value) => page.evaluate(async ({ name, value }) => {
      const fixture = window.__newsletterDesignsFixture
      const seen = await fixture.act('page_inspect', {})
      const control = seen.value?.controls?.find((entry) => entry.name === name)
      if (!control) return { status: 'missing', names: seen.value?.controls?.map((entry) => entry.name) }
      return fixture.act('page_select', { ref: control.ref, value })
    }, { name, value })
    let pressed = await press('1:2 columns')
    assert.equal(pressed.status, 'dispatched', JSON.stringify(pressed))
    assert.equal(pressed.role, 'radio', JSON.stringify(pressed))
    await page.waitForFunction(() => window.__newsletterDesignsFixture.choices().chosen === 'layout:oneTwo')
    await page.waitForTimeout(300)
    await screenshot('choices', { fullPage: true })
    pressed = await press('Horizontal')
    assert.equal(pressed.status, 'dispatched', JSON.stringify(pressed))
    await page.waitForFunction(() => window.__newsletterDesignsFixture.choices().look === 'horizontal')
    // The campaign already in the picker is chosen by picking it, as a person picking it again does.
    assert.equal((await press('Past')).status, 'dispatched')
    await page.getByRole('combobox', { name: 'Which campaign' }).waitFor()
    const first = (await fixture('choices')).pastId
    const picked = await chooseFrom('Which campaign', first)
    assert.equal(picked.status, 'dispatched', JSON.stringify(picked))
    await page.waitForFunction(() => window.__newsletterDesignsFixture.choices().chosen === 'past')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.deepEqual(errors, [])
  } catch (error) {
    await screenshot('failure').catch(() => undefined)
    const diagnostics = { width, failure: error.message.slice(0, 1500), errors, failed, navigations, url: page.url() }
    await writeFile(resolve(directory, `newsletter-designs-diagnostics-${width}.json`),
      JSON.stringify(diagnostics, null, 2)).catch(() => undefined)
    console.error(`Newsletter designs fixture failed: ${JSON.stringify(diagnostics)}`)
    throw error
  } finally { await context.close() }
}
