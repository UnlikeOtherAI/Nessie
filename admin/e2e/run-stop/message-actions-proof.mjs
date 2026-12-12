import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'

const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/message-actions')
const message = {
  content: 'Reply anchor', createdAt: '2026-09-29T10:00:00Z',
  id: '50000000-0000-4000-8000-000000000002', role: 'user',
  threadId: '50000000-0000-4000-8000-000000000001', reactions: [],
}
const me = {
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
  context: { bootstrapMode: false, channelId: null, organizationId: message.id,
    projectId: message.id, teamId: message.threadId },
  session: { issuedAt: message.createdAt, sessionId: message.threadId },
  user: { id: 'viewer', displayName: 'Viewer', email: 'viewer@example.test', roleIds: ['member'] },
}

const open = async (browser, options) => {
  const context = await browser.newContext({ locale: 'en-US', ...options })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'message-actions-fixture')
    localStorage.setItem('nessie.language', 'en-US')
    const originalFetch = window.fetch.bind(window)
    window.fetch = (input, init) => String(input).endsWith('/stream')
      ? Promise.resolve(new Response(new ReadableStream({ start(controller) {
        init?.signal?.addEventListener('abort', () => controller.close(), { once: true })
      } }), { headers: { 'content-type': 'text/event-stream' } }))
      : originalFetch(input, init)
  })
  const errors = []
  await context.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { data: me } })
    if (path === '/api/v1/tasks/projects') return route.fulfill({ json: { data: [] } })
    if (path === '/api/v1/messaging/threads/message-actions-fixture/read' && route.request().method() === 'POST') {
      assert.deepEqual(route.request().postDataJSON(), {
        rootMessageId: 'first', lastReadMessageId: 'first', unread: true,
      })
      return route.fulfill({ json: { data: { ok: true } } })
    }
    if (path.endsWith('/thinking')) return route.fulfill({ json: { data: { runs: [] } } })
    if (path.endsWith('/document-streams')) return route.fulfill({ json: { data: [] } })
    if (path.endsWith(`/messages/${message.id}`)) return route.fulfill({ json: { data: { message } } })
    if (path.endsWith('/messages')) return route.fulfill({
      json: { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } },
    })
    errors.push(`Unexpected request ${path}`)
    return route.fulfill({ status: 404, json: {} })
  })
  const page = await context.newPage()
  // The source server compiles a cold route before the page loads; on a busy
  // machine that outlasts Playwright's 30 s default.
  page.setDefaultNavigationTimeout(180_000)
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(`${ADMIN_URL}/e2e/run-stop/reactions.html`)
  const first = page.locator('[data-message-id="first"]')
  const second = page.locator('[data-message-id="second"]')
  await first.waitFor().catch((error) => {
    throw new Error(`${error.message}\n${errors.join('\n')}`)
  })
  const time = new Date('2026-09-29T12:00:00Z')
  await page.clock.install({ time })
  await page.clock.pauseAt(time)
  return { context, errors, first, page, second }
}

const isOpen = async (row, expected) => {
  assert.equal(await row.getAttribute('data-actions-open'), String(expected))
}

const verifyIconActions = async (row) => {
  const copy = await row.getByRole('button', { name: 'Copy message', exact: true }).boundingBox()
  assert.ok(copy)
  for (const name of ['Copy link to message', 'Mark as unread']) {
    const button = row.getByRole('button', { name, exact: true })
    assert.equal(await button.innerText(), '', name)
    assert.equal(await button.locator('svg').count(), 1, name)
    const bounds = await button.boundingBox()
    assert.ok(bounds)
    assert.equal(bounds.y, copy.y, name)
    assert.equal(bounds.height, copy.height, name)
    assert.ok(Math.abs(bounds.width - copy.width) < 1, name)
  }
}

export const verifyMessageActions = async (browser) => {
  await mkdir(screenshots, { recursive: true })
  for (const width of [320, 390, 768]) {
    const { context, errors, first, page, second } = await open(browser, {
      viewport: { width, height: 1024 }, hasTouch: true, isMobile: true,
    })
    try {
      const actions = first.getByTestId('message-actions')
      await first.getByText('A message for first actions.').tap({ position: { x: 2, y: 2 } })
      await isOpen(first, true)
      await verifyIconActions(first)
      const textBounds = await first.getByText('A message for first actions.').boundingBox()
      const controls = await actions.boundingBox()
      assert.ok(textBounds && controls && controls.y >= textBounds.y + textBounds.height,
        'the open toolbar leaves the selected message visible')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width,
        'opening the toolbar must not widen the page')
      const buttons = await actions.getByRole('button').evaluateAll((items) =>
        items.map((item) => item.getBoundingClientRect().toJSON()))
      assert.ok(buttons.length >= 7)
      assert.ok(buttons.every((button) => button.y === buttons[0].y && button.height === 44))
      assert.ok(controls.x >= 24 && controls.x + controls.width <= width - 24 + 0.1)
      const naturalWidth = buttons.length * 44 + (buttons.length - 1) * 2 + 6
      assert.ok(Math.abs(controls.width - Math.min(naturalWidth, width - 48)) < 1)
      assert.ok(Math.abs(controls.x - Math.min(textBounds.x, width - 24 - controls.width)) < 1)
      assert.ok(buttons.every((button) => Math.abs(button.width - buttons[0].width) < 1))
      await page.screenshot({ path: resolve(screenshots, `${width}-open.png`), fullPage: true })
      await first.getByRole('button', { name: 'Copy link to message' }).tap()
      const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()))
      assert.equal(copied.origin, new URL(ADMIN_URL).origin)
      assert.equal(copied.searchParams.get('team'), me.context.teamId)
      assert.equal(copied.searchParams.get('org'), me.context.organizationId)
      assert.equal(copied.searchParams.get('chat'),
        '/channels/message-menu-room/threads/message-actions-fixture?message=first')
      const marked = page.waitForResponse((response) => response.url().endsWith('/message-actions-fixture/read'))
      await first.getByRole('button', { name: 'Mark as unread' }).tap()
      assert.equal((await marked).status(), 200)
      await page.clock.runFor(4999)
      await isOpen(first, true)
      await page.clock.runFor(1)
      assert.equal(await first.getAttribute('data-actions-fading'), 'true')
      await actions.evaluate((element) => getComputedStyle(element).opacity)
      await page.waitForTimeout(100)
      const opacity = await actions.evaluate((element) => Number(getComputedStyle(element).opacity))
      assert.ok(opacity > 0 && opacity < 1, `visible fade midpoint: ${opacity}`)
      await page.screenshot({ path: resolve(screenshots, `${width}-fading.png`), fullPage: true })
      await page.clock.runFor(250)
      await isOpen(first, false)
      assert.equal(await actions.isVisible(), false, 'expired controls no longer accept taps')

      await first.getByText('A message for first actions.').tap({ position: { x: 2, y: 2 } })
      await page.clock.runFor(4500)
      await first.getByRole('button', { name: 'Copy message', exact: true }).tap()
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'A message for first actions.')
      await page.clock.runFor(4500)
      await isOpen(first, true)
      await page.clock.runFor(750)
      await isOpen(first, false)

      // Opening the picker counts as a press. Its portalled emoji buttons
      // also restart the row timer, and expiry closes the picker with its bar.
      await first.getByText('A message for first actions.').tap({ position: { x: 2, y: 2 } })
      await page.clock.runFor(4500)
      await first.getByRole('button', { name: 'Add emoji reaction', exact: true }).tap()
      const picker = page.getByRole('menu', { name: 'Add emoji reaction', exact: true })
      await picker.waitFor()
      const emoji = picker.locator('button[data-unified="1f600"]').first()
      await emoji.waitFor()
      await page.clock.runFor(4500)
      await isOpen(first, true)
      await emoji.tap()
      await page.getByTestId('message-action-result').getByText('😀', { exact: true }).waitFor()
      await page.clock.runFor(4500)
      await isOpen(first, true)
      await page.clock.runFor(750)
      await isOpen(first, false)

      await first.getByText('A message for first actions.').tap({ position: { x: 2, y: 2 } })
      await first.getByRole('button', { name: 'Add emoji reaction', exact: true }).tap()
      await picker.waitFor()
      await page.clock.runFor(5250)
      await isOpen(first, false)
      assert.equal(await picker.count(), 0, 'idle picker closes with its touch menu')

      for (const [name, result] of [['Reply in thread', 'reply'], ['Edit message', 'edit'], ['Delete message', 'delete']]) {
        await first.getByText('A message for first actions.').tap({ position: { x: 2, y: 2 } })
        await page.clock.runFor(4500)
        await first.getByRole('button', { name, exact: true }).focus()
        await page.keyboard.press('Enter')
        assert.equal(await page.getByTestId('message-action-result').innerText(), result)
        await page.clock.runFor(4500)
        await isOpen(first, true)
        await page.clock.runFor(750)
        await isOpen(first, false)
      }

      await first.getByText('A message for first actions.').tap({ position: { x: 2, y: 2 } })
      await page.clock.runFor(4500)
      await second.getByText('A message for second actions.').tap({ position: { x: 2, y: 2 } })
      await page.clock.runFor(1000)
      await isOpen(first, false)
      await isOpen(second, true)
      assert.equal(await second.getByRole('button', { name: 'Copy link to message' }).isVisible(), true)
      assert.equal(await second.getByRole('button', { name: 'Mark as unread' }).isVisible(), true)
      assert.equal(await second.getByRole('button', { name: 'Edit message' }).count(), 0)
      const shortMenu = await second.getByTestId('message-actions').boundingBox()
      const shortMessage = await second.getByText('A message for second actions.').boundingBox()
      assert.ok(shortMenu && shortMessage && Math.abs(shortMenu.x - shortMessage.x) < 1)
      await page.clock.runFor(4250)
      await isOpen(second, false)
      await page.screenshot({ path: resolve(screenshots, `${width}-closed.png`), fullPage: true })
      assert.deepEqual(errors, [])
    } finally { await context.close() }
  }

  const desktop = await open(browser, { viewport: { width: 1280, height: 800 } })
  try {
    await desktop.first.hover()
    await desktop.page.clock.runFor(6000)
    await verifyIconActions(desktop.first)
    assert.equal(await desktop.first.getByTestId('message-actions').isVisible(), true, 'mouse hover remains visible')
    await desktop.page.mouse.move(0, 0)
    assert.equal(await desktop.first.getByTestId('message-actions').isVisible(), false)
    await desktop.page.keyboard.press('Tab')
    await desktop.first.focus()
    assert.equal(await desktop.first.getByTestId('message-actions').isVisible(), true, 'keyboard reveal remains available')
    await desktop.page.screenshot({ path: resolve(screenshots, 'desktop-focus.png'), fullPage: true })
    assert.deepEqual(desktop.errors, [])
  } finally { await desktop.context.close() }

  const reduced = await open(browser, {
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce',
  })
  try {
    await reduced.first.getByText('A message for first actions.').tap({ position: { x: 2, y: 2 } })
    await reduced.page.clock.runFor(5001)
    await isOpen(reduced.first, false)
    assert.equal(await reduced.first.getByTestId('message-actions').isVisible(), false)
    assert.deepEqual(reduced.errors, [])
  } finally { await reduced.context.close() }
  console.log('message actions: touch inactivity, button resets, fade, picker dismissal, row switching, hover and reduced motion passed')
}
