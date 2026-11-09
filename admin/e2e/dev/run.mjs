import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { homedir } from 'node:os'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkAttention } from './attention-checks.mjs'
import { checkLiveSessions, REQUEST_SCREENS } from './live-sessions.mjs'
import { checkNewSession } from './new-session.mjs'

/**
 * Pictures of the Dev section over mock data, in each state a person can be
 * in, at 1280 and 390 px. A design-approval suite: it asserts that each screen
 * rendered without a page error and that what the screen is for is on it.
 *
 * It also pins the two decisions the column exists to make — that live work
 * is listed and parked work is folded away, and that owner input follows provider
 * capabilities while shared and raw-terminal views remain read-only — and,
 * through `./live-sessions.mjs`, what a session asks its owner and how live
 * changes reach the page.
 */
const output = resolve(homedir(), '.nessie/testing/dev')
const SCREENS = [
  { headline: 'Connect a computer', name: 'home-empty', query: 'state=first', desktopOnly: true },
  { headline: 'Top processes', name: 'computer-studio', query: 'page=computer' },
  { headline: 'Load more sessions', name: 'list-paged', query: 'pages=2' },
  { headline: 'From last reading', name: 'computer-stale', query: 'page=computer&readings=stale' },
  { headline: 'Claude Code', name: 'computer-accounts-missing', query: 'page=computer&accounts=missing' },
  { headline: 'Claude Code', name: 'computer-accounts-unavailable', query: 'page=computer&accounts=unavailable' },
  { headline: 'Top processes', name: 'computer-readonly', query: 'page=computer&accounts=readonly' },
  { headline: 'focused checks pass', name: 'chat-managed', query: 'page=watch&conversation=managed' },
  { headline: 'Interrupt', name: 'chat-working', query: 'page=watch&conversation=managed&working=1' },
  { headline: 'Queue for Codex', name: 'chat-queue', query: 'page=watch&conversation=queue&history=truncated' },
  { headline: 'Send to Claude', name: 'chat-push', query: 'page=watch&conversation=push' },
  { headline: 'Only the person', name: 'chat-readonly', query: 'page=watch&conversation=readonly' },
  { headline: 'Continue in', name: 'chat-unsupported', query: 'page=watch&conversation=unsupported' },
  { headline: 'Send', name: 'chat-offline', query: 'page=watch&conversation=managed&offline=1' },
  { headline: 'Top processes', name: 'computer-maxis', query: 'page=computer&computer=11111111-0000-4000-8000-000000000002' },
  { headline: 'Not answering', name: 'computer-offline', query: 'page=computer&computer=11111111-0000-4000-8000-000000000003' },
  { headline: 'Waiting for system readings', name: 'computer-unavailable', query: 'page=computer&readings=none' },
  { headline: 'not available', name: 'computer-missing', query: 'page=computer&computer=missing' },
  ...REQUEST_SCREENS,
]
const openSection = async (scope, label) => {
  const header = scope.locator('.sidebar-menu-header-press').filter({ hasText: label })
  await header.waitFor({ timeout: 60_000 })
  if (await header.getAttribute('aria-expanded') === 'false') await header.click()
}
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    for (const screen of SCREENS) {
      if (screen.desktopOnly && width === 390) continue
      await page.goto(`${ADMIN_URL}/e2e/dev/index.html?${screen.query}`, { timeout: 90_000 })
      // A phone draws one of the two halves, as the shell does, so the same
      // words exist in the other one hidden. Wait inside the half this screen
      // is about rather than on whichever copy the DOM holds first.
      const surface = screen.name === 'home-empty' || /page=(watch|computer)/.test(screen.query)
        ? page.locator('main') : page.getByRole('navigation', { name: 'Dev' })
      // Older work is behind the page that was read, so its button closes
      // Finished, the section that starts folded.
      if (screen.name === 'list-paged') await openSection(surface, 'Finished sessions')
      // A fold the picture is about is opened first.
      if (screen.open) await surface.getByText(screen.open, { exact: true }).click({ timeout: 60_000 })
      await surface.getByText(screen.headline, { exact: false }).first().waitFor({ timeout: 60_000 })
      if (screen.name === 'list-paged') {
        await surface.getByText('Waiting for input', { exact: false }).waitFor()
      }
      await page.waitForTimeout(250)
      await page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, `${screen.name}-${width}.png`) })
      if (width === 390 && screen.query.includes('page=computer')) {
        const memory = page.locator('main table thead th').last()
        if (await memory.count()) {
          const box = await memory.boundingBox()
          assert.ok(box && box.x + box.width <= width, 'process memory fits on the phone')
        }
        await page.locator('main').getByRole('button', { name: /Back/ }).first().click()
        await page.getByRole('navigation', { name: 'Dev' }).waitFor()
      }
    }
    assert.deepEqual(errors, [])
    for (const state of ['pending', 'accepted', 'failed', 'outcome_unknown', 'expired']) {
      await page.goto(`${ADMIN_URL}/e2e/dev/index.html?page=watch&conversation=managed&delivery=${state}`)
      await page.getByLabel('Message', { exact: true }).fill('Check the focused gate')
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      const notice = { pending: 'Waiting for Studio Mac to confirm delivery', accepted: 'Studio Mac accepted',
        failed: 'Studio Mac refused', outcome_unknown: 'Nessie couldn’t confirm', expired: 'This request expired' }[state]
      await page.getByText(notice, { exact: false }).waitFor()
      await page.screenshot({ fullPage: true, path: resolve(output, `chat-delivery-${state}-${width}.png`) })
      if (state === 'failed') {
        await page.getByRole('button', { name: 'Edit message', exact: true }).click()
        assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'Check the focused gate')
      }
    }
    await context.close()
  }
  const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width: 1280 } })
  const page = await context.newPage()
  await page.goto(`${ADMIN_URL}/e2e/dev/index.html?state=some`, { timeout: 90_000 })
  // Live work is listed; parked work waits behind its own fold, so a hundred
  // saved conversations cannot bury the two tasks that are running.
  await page.getByText('Rename the board column menu').first().waitFor({ timeout: 60_000 })
  // A computer says how much of this reader's work is on it, and one that is
  // not answering says that instead — never a stale reading.
  // By its own test id: a computer's name also appears on every task row
  // that runs there, so the name alone does not name the row.
  const nav = page.getByRole('navigation', { name: 'Dev' })
  await page.getByTestId('dev-computer-11111111-0000-4000-8000-000000000002').waitFor({ timeout: 30_000 })
  await nav.getByText('Not answering').waitFor({ timeout: 30_000 })
  assert.equal(await page.getByText('Email signature merge fields').count(), 0,
    'finished work is folded away until it is asked for')
  await page.getByRole('button', { name: /Finished sessions/ }).first().click()
  await page.getByText('Email signature merge fields').first().waitFor({ timeout: 30_000 })
  // A raw terminal is watched, never typed into. Two facts, both pinned
  // here: a session without a conversation has no composer, and the one text
  // field the terminal library creates for screen readers takes nothing — the
  // viewer runs with stdin disabled, and no API route would carry a keystroke
  // anywhere even if it did.
  await page.goto(`${ADMIN_URL}/e2e/dev/index.html?state=some&page=watch`, { timeout: 90_000 })
  const terminal = page.getByTestId('executor-terminal-screen')
  await terminal.waitFor({ timeout: 60_000 })
  assert.deepEqual(
    await page.locator('main textarea, main input:not([type=hidden])')
      .evaluateAll((nodes) => nodes.map((node) => node.className)),
    ['xterm-helper-textarea'],
    'the only text field on the watch screen is the terminal\'s own accessibility helper',
  )
  const before = await terminal.innerText()
  await page.locator('main textarea').fill('echo typed-by-a-person')
  await page.keyboard.press('Enter')
  assert.equal(await terminal.innerText(), before, 'typing at the viewer changes nothing on screen')
  await page.goto(`${ADMIN_URL}/e2e/dev/index.html?pages=2`)
  await openSection(page.getByRole('navigation', { name: 'Dev' }), 'Finished sessions')
  await page.getByRole('button', { name: 'Load more sessions' }).click()
  await page.locator('.sidebar-menu-header-press').filter({ hasText: 'Idle sessions' }).click()
  await page.getByText('Email signature merge fields', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Load more sessions' }).count(), 0)
  // Computers opens the dedicated monitor and switches readings with the selected machine.
  await page.goto(`${ADMIN_URL}/e2e/dev/index.html?state=some`)
  await page.getByTestId('dev-computer-11111111-0000-4000-8000-000000000002').click()
  await page.locator('main').getByText('76%', { exact: true }).waitFor()
  assert.equal(await page.getByTestId('dev-computer-11111111-0000-4000-8000-000000000002')
    .getAttribute('href'), '/dev/computers/11111111-0000-4000-8000-000000000002')
  await page.getByTestId('dev-computer-11111111-0000-4000-8000-000000000001').click()
  await page.locator('main').getByText('34%', { exact: true }).waitFor()
  assert.equal(await page.locator('main').getByText('76%', { exact: true }).count(), 0)
  assert.equal(await page.getByText('Needs you', { exact: true }).count(), 0)
  assert.equal(await page.getByText('Showing the newest work.', { exact: false }).count(), 0)
  // Four sections at one level, as Channels lists its own: Computers, then
  // the sessions by how alive they are. Each folds on its own header.
  assert.deepEqual(await page.getByRole('navigation', { name: 'Dev' }).locator('[data-menu-item="header"]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-menu-label'))),
  ['Computers', 'Active sessions', 'Idle sessions', 'Finished sessions'])
  const header = page.locator('.sidebar-menu-header-press').filter({ hasText: 'Computers' })
  await header.click()
  assert.equal(await header.getAttribute('aria-expanded'), 'false')
  await page.getByTestId('dev-computer-11111111-0000-4000-8000-000000000001').waitFor({ state: 'hidden' })
  await header.click()
  await page.getByTestId('dev-computer-11111111-0000-4000-8000-000000000001').waitFor()
  for (const mode of ['managed', 'queue', 'push']) {
    await page.goto(`${ADMIN_URL}/e2e/dev/index.html?page=watch&conversation=${mode}`)
    await page.getByLabel('Message', { exact: true }).fill('Oprav to prosím')
    await page.getByRole('button', { name: mode === 'managed' ? 'Send' : mode === 'queue' ? 'Queue for Codex (experimental)' : 'Send to Claude (experimental)', exact: true }).click()
    await page.getByText('Studio Mac accepted the request.', { exact: false }).waitFor()
    assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), '')
    await page.getByText('Tool: Edit', { exact: true }).click()
    await page.getByText('BoardColumnMenu.tsx', { exact: true }).waitFor()
  }
  await page.goto(`${ADMIN_URL}/e2e/dev/index.html?page=watch&conversation=managed&working=1`)
  await page.getByRole('button', { name: 'Interrupt', exact: true }).click()
  await page.getByText('Interrupt requested on Studio Mac.', { exact: false }).waitFor()
  await page.goto(`${ADMIN_URL}/e2e/dev/index.html?page=watch&conversation=managed&offline=1`)
  assert.equal(await page.getByLabel('Message', { exact: true }).isDisabled(), true)
  await page.goto(`${ADMIN_URL}/e2e/dev/index.html?page=watch&conversation=managed`)
  const attempts = await page.evaluateHandle(() => {
    const original = window.fetch.bind(window)
    const ids = []
    window.fetch = async (input, init) => {
      const response = await original(input, init)
      if (String(input).includes('/actions') && init?.method === 'POST') {
        ids.push(JSON.parse(String(init.body)).id)
        if (ids.length === 1) throw new TypeError('Fixture lost the response after dispatch')
      }
      return response
    }
    return ids
  })
  await page.getByLabel('Message', { exact: true }).fill('Check delivery before retrying')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await page.getByRole('alert').getByText('The request could not be confirmed.', { exact: false }).waitFor()
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await page.getByText('Studio Mac accepted the request.', { exact: false }).waitFor()
  const ids = await attempts.jsonValue()
  assert.equal(ids.length, 2)
  assert.equal(ids[0], ids[1], 'retry reconciles the dispatched request instead of creating another input')
  await attempts.dispose()
  await page.goto(`${ADMIN_URL}/e2e/dev/index.html?state=first`)
  await page.getByRole('button', { name: 'Connect a computer', exact: true }).click()
  await page.locator('main[data-fixture-path="/admin/computers"]').waitFor()
  assert.equal(await page.locator('main').getAttribute('data-fixture-path'), '/admin/computers')
  assert.equal(await page.locator('main').getAttribute('data-fixture-search'), '?create=private')
  await context.close()
  await checkLiveSessions(browser, output)
  await checkAttention(browser, output)
  await checkNewSession(browser, output)
  console.log(`Dev pictures taken: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
