import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Writing to a working run from its thought process. A pure fixture suite —
 * the real dialog and the real bare composer over the real API client, with
 * the runner answering `/api/**` — so it needs the admin and nothing behind
 * it. It pins:
 *
 * - while the run works, the dialog's foot carries the one composer, bare:
 *   the editor and Send, no toolbar, no dictation, at rest one line;
 * - Send and Enter each post one ordinary top-level message to the run's
 *   thread — text and an idempotency key, nothing a toolbar would add — and
 *   the editor empties on the server's answer;
 * - the run's end takes the composer away with the "still thinking" line;
 * - at 1280 px and at 390 px under a finger, with Send inside the frame and
 *   no sideways scroll.
 */

const THREAD_ID = '70000000-0000-4000-8000-000000000002'
const USER_ID = '70000000-0000-4000-8000-000000000022'
const T0 = '2026-10-12T09:00:00.000Z'
const TOKEN = 'thought-steering-fixture'

const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/thought-steering')

const me = {
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
  context: {
    bootstrapMode: false,
    channelId: null,
    organizationId: '70000000-0000-4000-8000-000000000020',
    projectId: null,
    teamId: null,
  },
  session: { issuedAt: T0, sessionId: '70000000-0000-4000-8000-000000000021' },
  user: { displayName: 'Ondřej Rafaj', email: 'ondrej@example.test', id: USER_ID, roleIds: ['member'] },
}

const sentMessage = (body) => ({
  agentId: null,
  content: body.content,
  createdAt: T0,
  id: `70000000-0000-4000-8000-0000000001${String(body.n).padStart(2, '0')}`,
  metadata: { authorship: 'person' },
  role: 'user',
  rootMessageId: null,
  threadId: THREAD_ID,
  userId: USER_ID,
})

const openCase = async (browser, contextOptions) => {
  const state = { posts: [], unexpected: [] }
  const context = await browser.newContext({ deviceScaleFactor: 2, ...contextOptions })
  await context.addInitScript((token) => { window.localStorage.setItem('nessie.admin.token', token) }, TOKEN)
  await context.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.headers().authorization !== `Bearer ${TOKEN}`) {
      state.unexpected.push(`${request.method()} ${path} without the session`)
      return route.fulfill({ json: { error: { code: 'UNAUTHORIZED', message: 'Signed out' } }, status: 401 })
    }
    if (path === '/api/auth/me') return route.fulfill({ json: { data: me } })
    // The mention-invite gate every composer carries reads the directory.
    if (request.method() === 'GET' && path === '/api/users') return route.fulfill({ json: { data: [] } })
    if (request.method() === 'POST' && path === `/api/threads/${THREAD_ID}/messages`) {
      const body = request.postDataJSON()
      state.posts.push(body)
      const message = sentMessage({ ...body, n: state.posts.length })
      return route.fulfill({ json: { data: { message, pendingAgentInvites: [] } }, status: 201 })
    }
    if (request.method() === 'GET' && path.startsWith(`/api/threads/${THREAD_ID}/runs/`)) {
      return route.fulfill({ json: { data: { entries: [], truncated: false } } })
    }
    if (request.method() === 'GET' && path.startsWith(`/api/threads/${THREAD_ID}/`)) {
      return route.fulfill({ json: { data: [], meta: { hasMore: false, nextCursor: null } } })
    }
    state.unexpected.push(`${request.method()} ${path}`)
    return route.fulfill({ json: { error: { code: 'NOT_FOUND', message: 'Not in this fixture' } }, status: 404 })
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(`${ADMIN_URL}/e2e/thought-steering/index.html`)
  const dialog = page.getByTestId('thought-process-dialog')
  await dialog.waitFor()
  const composer = dialog.locator('form.admin-compose-bare')
  await composer.waitFor()
  return { composer, context, dialog, errors, page, state }
}

const shot = (name) => resolve(screenshots, name)

const box = async (locator, label) => {
  const value = await locator.boundingBox()
  assert.ok(value, `${label} has a box`)
  return value
}

const assertInside = async (inner, outer, label) => {
  const [a, b] = [await box(inner, label), await box(outer, label)]
  assert.ok(a.x >= b.x - 0.5 && a.x + a.width <= b.x + b.width + 0.5, `${label}: inside horizontally`)
  assert.ok(a.y >= b.y - 0.5 && a.y + a.height <= b.y + b.height + 0.5, `${label}: inside vertically`)
}

// The bare composer: an editor and Send, nothing else, one line at rest.
const assertBare = async ({ composer, dialog }) => {
  assert.equal(await composer.locator('.admin-compose-bar').count(), 0, 'no toolbar')
  assert.equal(await composer.locator('button').count(), 1, 'Send is its only button')
  const send = composer.getByRole('button', { name: 'Send message' })
  assert.ok(await send.isDisabled(), 'an empty draft cannot be sent')
  const editor = composer.getByRole('textbox')
  assert.equal(
    await editor.getAttribute('aria-placeholder') ?? await editor.getAttribute('data-placeholder'),
    'Message Maxis — it reads this at its next step',
  )
  const footer = dialog.locator('footer')
  await assertInside(composer, footer, 'the composer')
  await assertInside(send, composer, 'Send')
  const line = await composer.evaluate((form) => getComputedStyle(form).getPropertyValue('--compose-line').trim())
  const height = (await box(composer, 'composer')).height
  assert.ok(height <= Number.parseFloat(line) + 2, `one line at rest (${height}px for a ${line} line)`)
  return { editor, send }
}

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(screenshots, { recursive: true })

  // ── At 1280 ───────────────────────────────────────────────────────────
  {
    const opened = await openCase(browser, { viewport: { height: 800, width: 1280 } })
    const { composer, context, dialog, errors, page, state } = opened
    const { editor, send } = await assertBare(opened)
    await page.screenshot({ path: shot('01-rest-desktop.png') })

    await editor.click()
    await page.keyboard.type('Look in ~/Projects/nessie instead — Kelpie and SalesNerd live there.')
    assert.ok(await send.isEnabled(), 'a draft can be sent')
    await assertInside(send, composer, 'Send beside a draft')
    await page.screenshot({ path: shot('02-draft-desktop.png') })

    await send.click()
    await page.waitForFunction(() => document.querySelector('form.admin-compose-bare [role="textbox"]')?.textContent === '')
    assert.equal(state.posts.length, 1)
    const [first] = state.posts
    assert.equal(first.content, 'Look in ~/Projects/nessie instead — Kelpie and SalesNerd live there.')
    assert.match(first.clientMessageId, /^[0-9a-f-]{36}$/)
    assert.deepEqual(
      Object.keys(first).sort(),
      ['clientMessageId', 'content'],
      'an ordinary message: no reply root, device or other toolbar extra',
    )

    // Enter sends too, the same way.
    await editor.click()
    await page.keyboard.type('Skip node_modules.')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelector('form.admin-compose-bare [role="textbox"]')?.textContent === '')
    assert.equal(state.posts.length, 2)
    assert.equal(state.posts[1].content, 'Skip node_modules.')
    assert.notEqual(state.posts[1].clientMessageId, first.clientMessageId)

    // The run ends: the record stays, the composer goes.
    await page.evaluate(() => { window.__thoughtSteeringFixture.streamDone() })
    await dialog.getByText('Reply posted. This is the complete record for that run.').waitFor()
    assert.equal(await composer.count(), 0, 'nothing to write to once the run ended')
    await page.screenshot({ path: shot('03-done-desktop.png') })
    assert.deepEqual(state.unexpected, [])
    assert.deepEqual(errors, [])
    await context.close()
  }

  // ── At 390, under a finger ────────────────────────────────────────────
  {
    const opened = await openCase(browser, {
      hasTouch: true, isMobile: true, viewport: { height: 844, width: 390 },
    })
    const { composer, context, errors, page, state } = opened
    const { editor, send } = await assertBare(opened)
    await editor.click()
    await page.keyboard.type('Also check ~/Projects_/Icon for the project icons, please.')
    await assertInside(send, composer, 'Send beside a draft on a phone')
    const { inner, scroll } = await page.evaluate(() => ({
      inner: window.innerWidth,
      scroll: document.documentElement.scrollWidth,
    }))
    assert.ok(scroll <= inner, `no sideways scroll (${scroll} > ${inner})`)
    await page.screenshot({ path: shot('04-draft-phone.png') })
    await send.tap()
    await page.waitForFunction(() => document.querySelector('form.admin-compose-bare [role="textbox"]')?.textContent === '')
    assert.equal(state.posts.length, 1)
    assert.deepEqual(state.unexpected, [])
    assert.deepEqual(errors, [])
    await context.close()
  }

  console.log(`Thought steering proofs passed; screenshots: ${screenshots}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
