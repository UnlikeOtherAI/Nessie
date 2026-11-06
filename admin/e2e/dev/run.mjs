import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Pictures of the Dev section over mock data, in each state a person can be
 * in, at 1280 and 390 px. A design-approval suite: it asserts that each screen
 * rendered without a page error and that what the screen is for is on it.
 *
 * It also pins the two decisions the column exists to make — that live work
 * is listed and parked work is folded away, and that nothing on the watch
 * screen offers to type into the session.
 */
const output = resolve(REPO_ROOT, 'e2e/screenshots/dev')
const SCREENS = [
  { headline: 'Top processes', name: 'computer-studio', query: 'page=computer' },
  { headline: 'Top processes', name: 'computer-maxis', query: 'page=computer&computer=11111111-0000-4000-8000-000000000002' },
  { headline: 'Offline.', name: 'computer-offline', query: 'page=computer&computer=11111111-0000-4000-8000-000000000003' },
  { headline: 'not available yet', name: 'computer-unavailable', query: 'page=computer&readings=none' },
  { headline: 'not available.', name: 'computer-missing', query: 'page=computer&computer=missing' },
  { headline: 'Computers', name: 'list-some', query: 'state=some' },
  // Said in both places, so the wait holds at a phone width where the
  // column is the page and the empty pane beside it is not drawn.
  { headline: 'Nothing is running', name: 'list-first', query: 'state=first' },
  { headline: 'Computers', name: 'list-one', query: 'state=one' },
  { headline: 'Rename the board column menu', name: 'watch', query: 'state=some&page=watch' },
  { headline: 'Rename the board column menu', name: 'watch-offline', query: 'state=some&page=watch&offline=1' },
  { headline: 'Rename the board column menu', name: 'watch-waiting', query: 'state=some&page=watch&screen=none' },
]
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
      await page.goto(`${ADMIN_URL}/e2e/dev/index.html?${screen.query}`, { timeout: 90_000 })
      // A phone draws one of the two halves, as the shell does, so the same
      // words exist in the other one hidden. Wait inside the half this screen
      // is about rather than on whichever copy the DOM holds first.
      const surface = /page=(watch|computer)/.test(screen.query)
        ? page.locator('main') : page.getByRole('navigation', { name: 'Computers' })
      await surface.getByText(screen.headline, { exact: false }).first().waitFor({ timeout: 60_000 })
      await page.waitForTimeout(250)
      await page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, `${screen.name}-${width}.png`) })
      if (width === 390 && screen.query.includes('page=computer')) {
        const memory = page.locator('main table thead th').last()
        if (await memory.count()) {
          const box = await memory.boundingBox()
          assert.ok(box && box.x + box.width <= width, 'process memory fits on the phone')
        }
        await page.locator('main').getByRole('button', { name: /Back/ }).first().click()
        await page.getByRole('navigation', { name: 'Computers' }).waitFor()
      }
    }
    assert.deepEqual(errors, [])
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
  const nav = page.getByRole('navigation', { name: 'Computers' })
  await page.getByTestId('dev-computer-11111111-0000-4000-8000-000000000002').waitFor({ timeout: 30_000 })
  await nav.getByText('Not answering').waitFor({ timeout: 30_000 })
  assert.equal(await page.getByText('Email signature merge fields').count(), 0,
    'finished work is folded away until it is asked for')
  await page.getByRole('button', { name: /Finished/ }).first().click()
  await page.getByText('Email signature merge fields').first().waitFor({ timeout: 30_000 })
  // The watch screen is a window, not a cockpit. Two facts, both pinned
  // here because the whole section is designed around them: there is no
  // composer, and the one text field the terminal library creates for screen
  // readers takes nothing — the viewer runs with stdin disabled, and no API
  // route would carry a keystroke anywhere even if it did.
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
  const header = page.locator('.sidebar-menu-header-press').filter({ hasText: 'Computers' })
  await header.click()
  assert.equal(await header.getAttribute('aria-expanded'), 'false')
  await header.click()
  await page.getByTestId('dev-computers').getByRole('button', { name: 'Computers', exact: true }).click()
  await page.getByTestId('dev-computer-11111111-0000-4000-8000-000000000001').waitFor({ state: 'hidden' })
  await page.getByTestId('dev-computers').getByRole('button', { name: 'Computers', exact: true }).click()
  await context.close()
  console.log(`Dev pictures taken: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
