import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

/** Actual Puck owner and revision autosave, through the native-absent SDK registry. */
export const verifyNewsletterFlow = async ({ browser, directory, width, origin }) => {
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
  await context.route('**/e2e/site-agent-pilot/newsletter.html', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy':
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
      + "connect-src 'self'; img-src 'self' data:; font-src 'self'; frame-src 'self' blob:; worker-src 'self' blob:" } })
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => { if (errors.length < 20) errors.push(error.message.slice(0, 500)) })
  page.on('console', (message) => {
    if (message.type() === 'error' && errors.length < 20) errors.push(message.text().slice(0, 500))
  })
  const snapshot = () => page.evaluate(() => window.__newsletterSiteAgentFixture.inspect())
  const manifest = (inventory) => inventory.value.capabilities.map(({ name, description, inputSchema, annotations }) =>
    ({ name, description, inputSchema, annotations }))
  const interactionShapes = (inventory) => [...new Set(inventory.value.controls.map((control) => JSON.stringify({
    role: control.role, type: control.type ?? '', operations: control.operations ?? [],
    gestures: control.gestures ?? [], modifiers: control.modifiers ?? [],
  })))].sort()
  const action = (name, args = {}) => page.evaluate(async ({ name, args }) => {
    const fixture = window.__newsletterSiteAgentFixture
    const inventory = await fixture.inspect()
    if (inventory.status !== 'observed') return { status: 'failed', error: inventory.error ?? 'page_unavailable' }
    const tool = inventory.value.capabilities.find((item) => item.name === name)
    if (!tool) return { status: 'failed', error: 'capability_unavailable' }
    // Keep the inspected ref and dispatch in one browser task. A separate
    // Playwright round trip allowed unrelated Puck commits to retire the lease.
    return fixture.execute({ ref: tool.ref,
      capabilityFingerprint: inventory.value.capabilityFingerprint, arguments: args })
  }, { name, args })
  const observe = async () => {
    const result = await action('newsletter_inspect')
    assert.equal(result.status, 'dispatched', JSON.stringify(result))
    assert.ok(result.value.observation, JSON.stringify(result))
    return result.value
  }
  const choose = async (type) => {
    // Observe and select in one browser task, for the reason `action` gives: a round trip between them can
    // see the preview's geometry move and retire the observation it was holding.
    const result = await page.evaluate(async (type) => {
      const fixture = window.__newsletterSiteAgentFixture
      const run = async (name, args) => {
        const inventory = await fixture.inspect()
        const tool = inventory.value.capabilities.find((item) => item.name === name)
        return fixture.execute({ ref: tool.ref, capabilityFingerprint: inventory.value.capabilityFingerprint,
          arguments: args })
      }
      const seen = await run('newsletter_inspect', {})
      const block = seen.value.blocks.find((item) => item.type === type)
      if (!block) return { status: 'failed', error: `No visible ${type}` }
      return run('newsletter_select', { observation: seen.value.observation, block: block.ref })
    }, type)
    assert.equal(result.value?.status, 'selected', JSON.stringify(result))
    await settle()
    return observe()
  }
  // Selection scrolls the Puck preview. Observe only after its write-lease geometry settles.
  const settle = () => page.evaluate(async () => {
      const frame = document.querySelector('iframe')
      const started = performance.now()
      let previous, stableSince = started
      while (performance.now() - started < 5000) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const geometry = JSON.stringify([frame.getBoundingClientRect(),
          ...[...frame.contentDocument.querySelectorAll('.nl-agent-block')].map((element) => element.getBoundingClientRect())])
        if (geometry !== previous) { previous = geometry; stableSince = performance.now() }
        if (performance.now() - stableSince >= 100) return
      }
      throw new Error('Newsletter selection geometry did not settle')
    })
  /**
   * Select an outlined block of a kind, as the Outline does: by default the last one the inspection did not
   * read, or with `first` the first of its kind wherever it is.
   */
  const reveal = async (type, first = false) => {
    const result = await page.evaluate(async ({ type, first }) => {
      const fixture = window.__newsletterSiteAgentFixture
      const run = async (name, args) => {
        const inventory = await fixture.inspect()
        const tool = inventory.value.capabilities.find((item) => item.name === name)
        return fixture.execute({ ref: tool.ref, capabilityFingerprint: inventory.value.capabilityFingerprint,
          arguments: args })
      }
      const seen = await run('newsletter_inspect', {})
      const entry = first ? seen.value.outline.find((item) => item.type === type)
        : seen.value.outline.filter((item) => item.type === type && !item.read).at(-1)
      if (!entry) return { status: 'failed', error: `No unread ${type} in the outline` }
      return run('newsletter_select', { observation: seen.value.observation, block: entry.ref })
    }, { type, first })
    assert.equal(result.value?.status, 'selected', JSON.stringify(result))
    await settle()
    return observe()
  }
  const screenshot = (name) => page.screenshot({ path: resolve(directory, `newsletter-${name}-${width}.png`),
    animations: 'disabled' })
  const applied = (result) => {
    assert.equal(result.status, 'dispatched', JSON.stringify(result))
    assert.equal(result.value.status, 'applied_locally', JSON.stringify(result))
    assert.equal(result.value.persisted, false, JSON.stringify(result))
  }
  try {
    assert.equal((await page.goto(`${origin}/e2e/site-agent-pilot/newsletter.html`))?.status(), 200)
    await page.waitForFunction(async () => {
      // The fixture's module registers itself once its locale catalogs have loaded.
      if (!window.__newsletterSiteAgentFixture) return false
      const inventory = await window.__newsletterSiteAgentFixture.inspect()
      return inventory.status === 'observed' && inventory.value.capabilities?.length === 8
    })
    await page.frameLocator('iframe').getByRole('heading', { name: 'Newsletter practice', exact: true }).waitFor()
    assert.equal(await page.frameLocator('iframe').locator('link[href^="https://fonts.googleapis.com/"]').count(), 0)
    assert.equal(await page.evaluate(() => 'modelContext' in document), false)
    let observed = await observe()
    assert.ok(observed.blocks.some((block) => block.type === 'Heading'))
    assert.equal(JSON.stringify(observed).includes('OFFSCREEN_NEWSLETTER_SENTINEL'), false)
    assert.equal(JSON.stringify(observed).includes('PARTIAL_NEWSLETTER_SENTINEL'), false)
    const partial = page.frameLocator('iframe').getByText('Partially visible paragraph.', { exact: true })
    const partialBounds = await partial.evaluate((element) => {
      const block = element.closest('.nl-agent-block').getBoundingClientRect()
      const frame = element.ownerDocument.defaultView.frameElement
      const bounds = frame.getBoundingClientRect()
      const scale = bounds.height / frame.clientHeight
      return { top: bounds.top + block.top * scale, bottom: bounds.top + block.bottom * scale,
        viewport: frame.ownerDocument.documentElement.clientHeight }
    })
    assert.ok(partialBounds.top < partialBounds.viewport && partialBounds.bottom > partialBounds.viewport)
    assert.equal(observed.blocks.some((item) => item.props.markup?.includes('Partially visible paragraph.')), false)
    const baseline = await page.evaluate(() => window.__newsletterSiteAgentFixture.registrations())
    const initialCapabilities = await snapshot()
    await screenshot('visible')
    observed = await choose('Heading')
    let block = observed.blocks.find((item) => item.type === 'Heading')
    applied(await action('newsletter_edit', { observation: observed.observation, block: block.ref,
      changes: { text: 'October plans', align: 'center' } }))
    await page.frameLocator('iframe').getByRole('heading', { name: 'October plans', exact: true }).waitFor()
    await page.waitForFunction(() => window.__newsletterSiteAgentFixture.persisted().content[0].props.text
      === 'October plans')
    await page.getByTestId('newsletter-save-state').filter({ hasText: /^saved$/ }).waitFor()
    assert.equal(await page.evaluate(() => window.__newsletterSiteAgentFixture.registrations()), baseline)
    const editedCapabilities = await snapshot()
    assert.deepEqual(manifest(editedCapabilities), manifest(initialCapabilities))
    assert.equal(editedCapabilities.value.capabilityStatus, initialCapabilities.value.capabilityStatus)
    // The composite index includes DOM interaction shapes. Selecting a block
    // replaces root-style fields with its own controls on desktop, so that
    // freshness fingerprint must change even though semantic registration is stable.
    const sameInteractions = JSON.stringify(interactionShapes(editedCapabilities))
      === JSON.stringify(interactionShapes(initialCapabilities))
    assert.equal(editedCapabilities.value.capabilityFingerprint === initialCapabilities.value.capabilityFingerprint,
      sameInteractions)
    observed = await choose('Text')
    const inline = page.frameLocator('iframe').locator('.nl-text [contenteditable="true"]').first()
    await inline.focus()
    const activeEditor = await action('newsletter_inspect')
    assert.equal(activeEditor.value.reason, 'newsletter_edit_in_progress', JSON.stringify(activeEditor))
    await page.getByRole('button', { name: 'Hide preview from agent', exact: true }).focus()
    assert.equal(await inline.evaluate((element) => element.ownerDocument.hasFocus()), false)
    observed = await observe()
    block = observed.blocks.find((item) => item.type === 'Text')
    applied(await action('newsletter_edit', { observation: observed.observation, block: block.ref,
      changes: { markup: '**Čau** <img src=x onerror=alert(1)> [unsafe](javascript:alert)' } }))
    const rich = await page.evaluate(() => window.__newsletterSiteAgentFixture.document().content
      .find((item) => item.type === 'Text').props.html)
    assert.ok(rich.includes('<strong>Čau</strong>'))
    assert.equal(rich.includes('<img'), false)
    assert.equal(rich.includes('href="javascript:'), false)
    await screenshot('edited')
    // These policy markers belong to a descendant, not the wrapper that published its ref.
    const heading = page.frameLocator('iframe').getByRole('heading', { name: 'October plans', exact: true })
    for (const marker of ['data-nessie-private', 'data-nessie-site-agent-ignore']) {
      await heading.evaluate((element, name) => element.setAttribute(name, ''), marker)
      observed = await observe()
      assert.equal(JSON.stringify(observed).includes('October plans'), false)
      assert.ok(observed.blocks.some((item) => item.type === 'Text'))
      await heading.evaluate((element, name) => element.removeAttribute(name), marker)
    }
    if (width === 1280) {
      observed = await choose('Heading')
      const field = page.locator('.nl-builder-fields input[type="text"]').first()
      await field.focus()
      const draft = await action('newsletter_inspect')
      assert.equal(draft.value.reason, 'newsletter_edit_in_progress', JSON.stringify(draft))
      await field.evaluate((element) => element.blur())
    }
    observed = await choose('Button')
    block = observed.blocks.find((item) => item.type === 'Button')
    const target = observed.blocks.find((item) => item.type === 'Heading')
    applied(await action('newsletter_order', { observation: observed.observation, block: block.ref,
      target: target.ref, placement: 'before' }))
    assert.equal(await page.evaluate(() => window.__newsletterSiteAgentFixture.document().content[0].type), 'Button')
    observed = await observe()
    block = observed.blocks.find((item) => item.type === 'Heading')
    applied(await action('newsletter_insert', { observation: observed.observation, type: 'Divider',
      target: block.ref, placement: 'before' }))
    observed = await choose('Divider')
    block = observed.blocks.find((item) => item.type === 'Divider')
    applied(await action('newsletter_remove', { observation: observed.observation, block: block.ref }))
    observed = await observe()
    applied(await action('newsletter_style', { observation: observed.observation, changes: { accentColor: '#123456' } }))
    await page.waitForFunction(() => window.__newsletterSiteAgentFixture.persisted().root.props.accentColor === '#123456')
    await screenshot('ordered')

    // Out of view. The generic page_scroll moves the host page, not the preview's own scroller, so it brings
    // nothing new into the preview; the outline names every block, and selecting one there scrolls it in.
    observed = await observe()
    const seenBefore = observed.blocks.length
    assert.equal(observed.outline.length, (await page.evaluate(() => window.__newsletterSiteAgentFixture.document()))
      .content.length)
    assert.equal(JSON.stringify(observed).includes('OFFSCREEN_NEWSLETTER_SENTINEL'), false)
    const scrolled = await page.evaluate(() =>
      window.__newsletterSiteAgentFixture.act('page_scroll', { direction: 'down', amount: 2000 }))
    assert.equal(scrolled.status, 'dispatched', JSON.stringify(scrolled))
    observed = await observe()
    assert.equal(JSON.stringify(observed).includes('OFFSCREEN_NEWSLETTER_SENTINEL'), false)
    assert.equal(observed.blocks.length, seenBefore)
    observed = await reveal('Heading')
    let far = observed.blocks.find((item) => item.props.text === 'OFFSCREEN_NEWSLETTER_SENTINEL')
    assert.ok(far?.selected, JSON.stringify(observed.blocks.map(({ type, props }) => ({ type, text: props.text }))))
    applied(await action('newsletter_edit', { observation: observed.observation, block: far.ref,
      changes: { text: 'Found far down' } }))
    await page.frameLocator('iframe').getByRole('heading', { name: 'Found far down', exact: true }).waitFor()
    await screenshot('revealed')
    // A block taller than the preview is read and edited while it fills it.
    observed = await reveal('Text')
    far = observed.blocks.find((item) => item.props.markup?.includes('PARTIAL_NEWSLETTER_SENTINEL'))
    assert.ok(far?.selected, JSON.stringify(observed.outline))
    applied(await action('newsletter_edit', { observation: observed.observation, block: far.ref,
      changes: { align: 'center' } }))
    assert.ok(await page.evaluate(() => window.__newsletterSiteAgentFixture.document().content
      .find((item) => item.type === 'Text' && item.props.html.includes('PARTIAL_NEWSLETTER_SENTINEL'))
      .props.html.startsWith('<p style="text-align: center">')))

    // A Text block keeps its alignment when its words change, and underline and struck words go both ways.
    observed = await choose('Text')
    block = observed.blocks.find((item) => item.type === 'Text' && item.selected)
    applied(await action('newsletter_edit', { observation: observed.observation, block: block.ref,
      changes: { align: 'right' } }))
    observed = await observe()
    block = observed.blocks.find((item) => item.type === 'Text' && item.selected)
    applied(await action('newsletter_edit', { observation: observed.observation, block: block.ref,
      changes: { markup: 'Now __underlined__ and ~~struck~~' } }))
    observed = await observe()
    block = observed.blocks.find((item) => item.type === 'Text' && item.selected)
    assert.equal(block.props.markup, 'Now __underlined__ and ~~struck~~')
    assert.equal(block.props.align, 'right')

    // Duplicate, as the block's own Duplicate button does.
    const buttons = async () => (await page.evaluate(() => window.__newsletterSiteAgentFixture.document()))
      .content.filter((item) => item.type === 'Button').length
    const buttonsBefore = await buttons()
    observed = await reveal('Button', true)
    block = observed.blocks.find((item) => item.type === 'Button' && item.selected)
    applied(await action('newsletter_duplicate', { observation: observed.observation, block: block.ref }))
    assert.equal(await buttons(), buttonsBefore + 1)
    await page.getByTestId('newsletter-save-state').filter({ hasText: /^saved$/ }).waitFor()
    assert.equal(await page.evaluate(() => window.__newsletterSiteAgentFixture.persisted().content
      .filter((item) => item.type === 'Button').length), buttonsBefore + 1)

    // The heading font and the button corners go back to their defaults.
    observed = await observe()
    applied(await action('newsletter_style', { observation: observed.observation,
      changes: { headingFontFamily: null, buttonShape: null } }))
    await screenshot('duplicated')
    assert.equal(await page.evaluate(() => window.__newsletterSiteAgentFixture.registrations()), baseline)
    await page.getByRole('button', { name: 'Hide preview from agent', exact: true }).click()
    assert.equal((await snapshot()).value.capabilities.length, 0)
    await page.getByRole('button', { name: 'Show preview', exact: true }).click()
    await page.getByRole('button', { name: 'Make read only', exact: true }).click()
    await page.waitForFunction(async () =>
      (await window.__newsletterSiteAgentFixture.inspect()).value.capabilities.length === 2)
    await screenshot('readonly')
    await page.getByRole('button', { name: 'Allow editing', exact: true }).click()
    await page.waitForFunction(async () =>
      (await window.__newsletterSiteAgentFixture.inspect()).value.capabilities.length === 8)
    observed = await choose('Heading')
    block = observed.blocks.find((item) => item.type === 'Heading')
    await page.evaluate(() => window.__newsletterSiteAgentFixture.conflict())
    applied(await action('newsletter_edit', { observation: observed.observation, block: block.ref,
      changes: { text: 'Conflicted local edit' } }))
    await page.getByTestId('newsletter-save-state').filter({ hasText: /^conflict$/ }).waitFor()
    assert.equal((await snapshot()).value.capabilities.length, 2)
    assert.equal(await page.evaluate(() => window.__newsletterSiteAgentFixture.persisted().content
      .some((item) => item.props.text === 'Conflicted local edit')), false)
    await screenshot('conflict')
    await page.evaluate(() => window.__newsletterSiteAgentFixture.switchTeam())
    const retired = await action('newsletter_inspect')
    assert.equal(retired.value.reason, 'newsletter_unavailable', JSON.stringify(retired))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.deepEqual(errors, [])
  } catch (error) {
    await screenshot('failure').catch(() => undefined)
    const diagnostics = { width, failure: error.message.slice(0, 1500), errors }
    await writeFile(resolve(directory, `newsletter-diagnostics-${width}.json`), JSON.stringify(diagnostics, null, 2))
      .catch(() => undefined)
    console.error(`Newsletter fixture failed: ${JSON.stringify(diagnostics)}`)
    throw error
  } finally { await context.close() }
}
