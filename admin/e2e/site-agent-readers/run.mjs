import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const evidence = resolve(process.env.SITE_AGENT_READER_EVIDENCE_DIR ?? '')
const fromRepo = relative(REPO_ROOT, evidence)
assert.ok(process.env.SITE_AGENT_READER_EVIDENCE_DIR && fromRepo
  && (fromRepo.startsWith('..') || isAbsolute(fromRepo)), 'Set evidence outside the worktree')
await mkdir(evidence, { recursive: true })
let stage = 'startup', width = null, page = null, browser
const completed = []
const inspect = async () => page.evaluate(async () => {
  for (let attempt = 0; attempt < 10; attempt++) {
    const result = await window.__siteAgentCanvasTools.inspect()
    if (result.status === 'observed' && result.value.capabilityStatus === 'ready') return result.value
    await new Promise((done) => setTimeout(done, 50))
  }
  throw new Error('current_index_not_ready')
})
const invoke = async (name, args = {}) => {
  const snapshot = await inspect()
  const capability = snapshot.capabilities.find((candidate) => candidate.name === name)
  assert.ok(capability, `Missing ${name}`)
  const result = await page.evaluate(([ref, capabilityFingerprint, arguments_]) =>
    window.__siteAgentCanvasTools.execute('page_tool_execute', { ref, capabilityFingerprint, arguments: arguments_ }),
  [capability.ref, snapshot.capabilityFingerprint, args])
  assert.equal(result.status, 'dispatched', JSON.stringify(result))
  await page.waitForTimeout(75)
  return result.value
}
const observed = async (name, args) => {
  const value = await invoke(name, args)
  assert.equal(value.status, 'observed', JSON.stringify(value))
  return value
}
const click = async (name) => {
  const matches = (await inspect()).controls.filter((control) => control.name === name && !control.disabled)
  assert.equal(matches.length, 1, `One observed control: ${name}`)
  const result = await page.evaluate((ref) => window.__siteAgentCanvasTools.execute('page_click', { ref }),
    matches[0].ref)
  assert.equal(result.status, 'dispatched', JSON.stringify(result))
}
const state = () => page.evaluate(() => window.__readerFixture)
const settleReader = async () => page.locator('iframe[title="Current email"]').evaluate(async (iframe) => {
  let previous = '', stable = 0, geometry
  // A new srcDoc can paint its text before onLoad/ResizeObserver commits the
  // parent's measured height and the browser clamps the conversation scroll.
  for (let frame = 0; frame < 30; frame++) {
    await new Promise((done) => requestAnimationFrame(done))
    const document = iframe.contentDocument
    const content = document?.getElementById('nessie-email-content')
    const scroller = iframe.closest('[data-reader-scroll]')
    if (!document || document.readyState !== 'complete' || !content || !scroller) { stable = 0; continue }
    const transform = document.defaultView.getComputedStyle(content).transform
    const scale = transform === 'none' ? 1 : new DOMMatrixReadOnly(transform).d
    const expectedHeight = Math.max(1, Math.ceil(content.scrollHeight * scale))
    geometry = { height: iframe.clientHeight, expectedHeight, width: iframe.clientWidth,
      contentHeight: content.scrollHeight, contentWidth: content.scrollWidth,
      scrollTop: scroller.scrollTop, scrollHeight: scroller.scrollHeight, viewport: scroller.clientHeight }
    const current = JSON.stringify(geometry)
    stable = iframe.clientHeight === expectedHeight && current === previous ? stable + 1 : 0
    if (stable >= 2) return
    previous = current
  }
  throw new Error(`reader_load_not_settled: ${JSON.stringify(geometry)}`)
})
const scrollReader = async (end) => page.locator('[data-reader-scroll]').evaluate(async (element, toEnd) => {
  element.scrollTo({ top: toEnd ? element.scrollHeight : 0, behavior: 'instant' })
  let previous = '', stable = 0, geometry
  // Scroll events invalidate SDK leases on the render cycle, and the reader
  // measures its iframe in rAF. Finish browser preparation before minting refs.
  for (let frame = 0; frame < 10; frame++) {
    await new Promise((done) => requestAnimationFrame(done))
    geometry = { top: element.scrollTop, height: element.scrollHeight, viewport: element.clientHeight,
      frameHeight: element.querySelector('iframe')?.getBoundingClientRect().height ?? 0 }
    const current = JSON.stringify(geometry)
    const expected = toEnd ? Math.max(0, geometry.height - geometry.viewport) : 0
    stable = current === previous && Math.abs(geometry.top - expected) < 1 ? stable + 1 : 0
    if (stable >= 2) return
    previous = current
  }
  throw new Error(`reader_scroll_not_settled: ${JSON.stringify(geometry)}`)
}, end)
const fixture = async (surface, suffix = '') => {
  await page.goto(`${ADMIN_URL}/e2e/site-agent-readers/index.html?surface=${surface}${suffix}`)
  await page.locator('[data-ready]').waitFor()
}
const admin = await startAdmin({ reuseExisting: false })
try {
  browser = await launchBrowser()
  for (width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    stage = 'mail-initial-load-and-measure'
    await fixture('mail')
    await page.frameLocator('iframe[title="Current email"]').getByText('Painted email introduction.').waitFor()
    await settleReader()
    await page.waitForFunction(() => document.querySelector('iframe[title="Current email"]').offsetHeight > 1000)
    stage = 'mail-painted-text'
    let mail = await observed('mail_html_read')
    assert.match(mail.text, /Painted email introduction/)
    for (const hidden of ['Private child sentinel', 'Hidden attribute sentinel', 'Hidden CSS sentinel',
      'Transparent text sentinel', 'Clipped child sentinel', 'Offscreen footer sentinel', 'Unrelated frame sentinel']) {
      assert.equal(mail.text.includes(hidden), false, hidden)
    }
    assert.equal(mail.links.length, 1)
    stage = 'mail-existing-link-owner'
    const anchor = page.frameLocator('iframe[title="Current email"]').getByRole('link', { name: 'Observed link' })
    let followed = 0
    await context.route('https://example.com/observed', async (route) => {
      followed++
      await route.fulfill({ contentType: 'text/plain', body: 'Observed email link destination.' })
    })
    // The email realm deliberately cannot run scripts. Verify the anchor's real
    // default navigation instead of injecting a child-realm event callback.
    const [destination, activation] = await Promise.all([
      context.waitForEvent('page', { timeout: 5000 }),
      invoke('mail_html_open_link', { ref: mail.links[0].ref }),
    ])
    assert.equal(activation.status, 'dispatched')
    await destination.waitForLoadState('domcontentloaded')
    assert.equal(destination.url(), 'https://example.com/observed')
    assert.equal(await destination.locator('body').innerText(), 'Observed email link destination.')
    assert.equal(followed, 1)
    await destination.close()
    assert.equal((await invoke('mail_html_open_link', { ref: mail.links[0].ref })).status, 'failed')
    assert.equal(followed, 1, 'A retired link reference must not navigate again')
    mail = await observed('mail_html_read')
    const oldLink = mail.links[0].ref
    stage = 'mail-offscreen-link-refusal'
    await scrollReader(true)
    assert.equal((await invoke('mail_html_open_link', { ref: oldLink })).status, 'failed')
    stage = 'mail-changed-destination-refusal'
    await scrollReader(false)
    mail = await observed('mail_html_read')
    await anchor.evaluate((element) => { element.href = 'https://example.com/changed' })
    assert.equal((await invoke('mail_html_open_link', { ref: mail.links[0].ref })).status, 'failed')
    stage = 'mail-scroll-current-portion'
    await scrollReader(true)
    mail = await observed('mail_html_read')
    assert.match(mail.text, /Offscreen footer sentinel/)
    assert.equal(mail.text.includes('Painted email introduction'), false)
    await page.screenshot({ path: resolve(evidence, `mail-scrolled-${width}.png`) })
    stage = 'mail-replace-request'
    await click('Replace message')
    stage = 'mail-replacement-load-and-measure'
    await page.frameLocator('iframe[title="Current email"]').getByText('Replacement message only.').waitFor()
    await settleReader()
    stage = 'mail-replacement-observation'
    mail = await observed('mail_html_read')
    assert.match(mail.text, /Replacement message only/)
    stage = 'mail-replacement-stale-link-refusal'
    assert.equal((await invoke('mail_html_open_link', { ref: oldLink })).status, 'failed')
    stage = 'mail-private-reader-unavailable'
    await page.locator('iframe[title="Current email"]')
      .evaluate((element) => element.setAttribute('data-nessie-private', ''))
    assert.equal((await inspect()).capabilities.some((capability) => capability.name === 'mail_html_read'), false)
    completed.push({ width, mail: true, privateHiddenClippedOtherFrameExcluded: true })

    stage = 'crop-observe-clamp-stale'
    await fixture('crop')
    await page.getByRole('dialog').waitFor()
    await page.waitForFunction(() => document.querySelector('[role="dialog"] img')?.naturalWidth === 640)
    let crop = await observed('image_crop_inspect')
    assert.equal(crop.maxX, 160); assert.equal(crop.maxY, 0)
    assert.equal((await invoke('image_crop_pan', { ref: 'guessed', x: 0, y: 0 })).status, 'failed')
    assert.equal((await invoke('image_crop_pan', { ref: crop.ref, x: 999, y: 999 })).status, 'dispatched')
    assert.equal((await invoke('image_crop_pan', { ref: crop.ref, x: 0, y: 0 })).status, 'failed')
    crop = await observed('image_crop_inspect')
    assert.equal(crop.x, 160); assert.equal(crop.y, 0)
    stage = 'crop-native-zoom-and-stale-reference'
    const zoom = (await inspect()).controls.find((control) => control.type === 'range')
    assert.ok(zoom)
    const fill = await page.evaluate((ref) => window.__siteAgentCanvasTools.execute('page_fill',
      { fields: [{ ref, value: '2' }] }), zoom.ref)
    assert.equal(fill.status, 'dispatched', JSON.stringify(fill))
    assert.equal((await invoke('image_crop_pan', { ref: crop.ref, x: 0, y: 0 })).status, 'failed')
    crop = await observed('image_crop_inspect')
    assert.equal(crop.zoom, 2); assert.equal(crop.maxX, 480); assert.equal(crop.maxY, 160)
    stage = 'crop-final-pan'
    assert.equal((await invoke('image_crop_pan', { ref: crop.ref, x: 480, y: 160 })).status, 'dispatched')
    await page.screenshot({ path: resolve(evidence, `crop-edited-${width}.png`) })
    stage = 'crop-busy-admission'
    await page.evaluate(() => window.__cropBusy(true))
    assert.equal((await inspect()).capabilities.some((capability) => capability.name === 'image_crop_pan'), false)
    assert.equal((await observed('image_crop_inspect')).readOnly, true)
    stage = 'crop-normal-save'
    await page.evaluate(() => window.__cropBusy(false))
    await click('Save')
    await page.getByText('Crop closed', { exact: true }).waitFor()
    const saved = (await state()).calls.find((call) => call.kind === 'save')
    assert.equal(saved.width, 512); assert.equal(saved.height, 512)
    assert.deepEqual(saved.center, [255, 0, 0, 255])
    assert.equal((await inspect()).capabilities.some((capability) => capability.name === 'image_crop_inspect'), false)
    completed.push({ width, crop: true, busyRefused: true, normalPngSave: true })

    stage = 'sidebar-initial-mount-registration'
    await fixture('sidebar')
    // No pointer interaction, delayed scrollbar rerender or capability retry:
    // the initially committed ready list must already own its registration.
    let order = await observed('sidebar_order_inspect')
    assert.equal(order.rows.length, 3)
    stage = 'sidebar-current-order'
    const first = order.rows.find((row) => row.label === 'first mailbox')
    const third = order.rows.find((row) => row.label === 'third mailbox')
    assert.equal((await invoke('sidebar_order_move', { ref: first.ref, toRef: 'disabled' })).status, 'failed')
    assert.equal((await invoke('sidebar_order_move', { ref: first.ref, toRef: third.ref })).status, 'dispatched')
    assert.deepEqual((await state()).ids, ['second', 'third', 'first', 'disabled'])
    assert.equal((await state()).calls.length, 1)
    assert.equal((await invoke('sidebar_order_move', { ref: first.ref, toRef: third.ref })).status, 'failed')
    stage = 'sidebar-private-and-navigation-retirement'
    order = await observed('sidebar_order_inspect')
    const second = order.rows.find((row) => row.label === 'second mailbox')
    await page.locator('[data-sidebar-reorder-id="second"] [data-menu-part="label"]')
      .evaluate((element) => element.setAttribute('data-nessie-private', ''))
    assert.equal((await observed('sidebar_order_inspect')).rows
      .some((row) => row.label === 'second mailbox'), false)
    assert.equal((await invoke('sidebar_order_move', { ref: second.ref, toRef: third.ref })).status, 'failed')
    await page.locator('[data-sidebar-reorder-id="second"] [data-menu-part="label"]')
      .evaluate((element) => element.removeAttribute('data-nessie-private'))
    order = await observed('sidebar_order_inspect')
    await page.evaluate(() => window.__readerRouter.navigate('/next'))
    assert.equal((await invoke('sidebar_order_move', {
      ref: order.rows[0].ref, toRef: order.rows[1].ref,
    })).status, 'failed')
    await page.screenshot({ path: resolve(evidence, `sidebar-reordered-${width}.png`) })
    await fixture('sidebar', '&readonly=1')
    assert.equal((await inspect()).capabilities
      .some((capability) => capability.name.startsWith('sidebar_order_')), false)
    completed.push({ width, sidebarOrder: true, disabledPrivateStaleReadOnlyRefused: true })

    for (const kind of ['column', 'browser', 'sidebar', 'panel']) {
      stage = `separator-${kind}`
      await fixture('separator', `&kind=${kind}`)
      await page.getByRole('separator').waitFor({ state: width === 390 && kind === 'panel' ? 'hidden' : 'visible' })
      const supported = !(width === 390 && (kind === 'sidebar' || kind === 'panel'))
      assert.equal((await inspect()).capabilities
        .some((capability) => capability.name === 'separator_inspect'), supported)
      if (supported) {
        stage = `separator-${kind}-commit`
        let separator = await observed('separator_inspect')
        assert.ok(separator.max >= separator.min)
        assert.equal(separator.unit, kind === 'sidebar' ? 'percent' : 'pixels')
        const requested = kind === 'sidebar' ? 30 : 340
        assert.equal((await invoke('separator_resize', { ref: separator.ref, value: requested })).status, 'dispatched')
        assert.equal((await invoke('separator_resize', { ref: separator.ref, value: separator.min })).status, 'failed')
        separator = await observed('separator_inspect')
        assert.ok(Math.abs(separator.value - requested) < 0.01)
        assert.equal(Number(await page.getByRole('separator').getAttribute('aria-valuenow')), requested)
        if (kind === 'sidebar') {
          assert.match(await page.evaluate(() => document.cookie), /sidebarWidthPercent-comms=30/)
        } else {
          assert.equal((await state()).calls.length, 1)
          assert.equal((await state()).calls[0].commit, true)
        }
        stage = `separator-${kind}-clamp`
        assert.equal((await invoke('separator_resize', { ref: separator.ref, value: -999 })).status, 'dispatched')
        separator = await observed('separator_inspect')
        assert.equal(separator.value, separator.min)
        const stale = separator.ref
        await page.screenshot({ path: resolve(evidence, `separator-${kind}-${width}.png`) })
        stage = `separator-${kind}-navigation-retirement`
        await page.evaluate(() => window.__readerRouter.navigate('/next'))
        assert.equal((await invoke('separator_resize', { ref: stale, value: separator.max })).status, 'failed')
        await page.getByRole('separator').evaluate((element) => element.setAttribute('data-nessie-private', ''))
        assert.equal((await inspect()).capabilities
          .some((capability) => capability.name === 'separator_inspect'), false)
      }
      stage = `separator-${kind}-readonly`
      await fixture('separator', `&kind=${kind}&readonly=1`)
      assert.equal((await inspect()).capabilities.some((capability) => capability.name === 'separator_resize'), false)
      completed.push({ width, separator: kind, supported, currentOwnerCommit: supported, readOnlyExcluded: true })
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  await writeFile(resolve(evidence, 'verification.json'), JSON.stringify({ status: 'passed', completed }, null, 2))
  console.log(JSON.stringify({ status: 'passed', completed, evidence }))
} catch (error) {
  console.error(error)
  console.error(admin.output().slice(-4000))
  const current = await page?.evaluate(async () => {
    const snapshot = await window.__siteAgentCanvasTools?.inspect()
    return { indexStatus: snapshot?.status,
      capabilities: snapshot?.status === 'observed'
        ? snapshot.value.capabilities.map(({ name }) => name) : [],
      sidebarLists: [...document.querySelectorAll('.sidebar-menu-list')].slice(0, 20).map((element) => {
        const bounds = element.getBoundingClientRect(), style = getComputedStyle(element)
        return { connected: element.isConnected, bounds: bounds.toJSON(), display: style.display,
          visibility: style.visibility, private: Boolean(element.closest('[data-nessie-private]')),
          rows: element.querySelectorAll('[data-sidebar-reorder-id]').length }
      }),
    }
  }).catch(() => undefined)
  await writeFile(resolve(evidence, 'failure.json'), JSON.stringify({ stage, width,
    error: { name: error.name, message: error.message }, current, completed }, null, 2))
  await page?.screenshot({ path: resolve(evidence, `failure-${width}.png`) }).catch(() => undefined)
  process.exitCode = 1
} finally {
  await browser?.close()
  await stopProcess(admin)
}
