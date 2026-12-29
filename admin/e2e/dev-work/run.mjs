import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { checkAvailability, checkPauseDurations } from './availability.mjs'
import { checkSessionRecovery } from './session-recovery.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Pictures of Dev's ticket-first screens over mock data, at 1280 and 390 px,
 * into `~/.nessie/testing/dev-work`. A design-approval suite: it asserts that
 * each screen rendered without a page error and that what it is for is on it,
 * and it presses the controls a person would: a machine's switch, Pause all
 * work and Resume, and a ticket's machine.
 */
const output = resolve(homedir(), '.nessie/testing/dev-work')
const WORKING = '10000000-0000-4000-8000-000000000002'
const APPROVAL = '10000000-0000-4000-8000-000000000003'
const STUDIO = '20000000-0000-4000-8000-000000000001'
const LIBERATOR = '20000000-0000-4000-8000-000000000005'
const SCREENS = [
  { name: 'work', path: '/dev', phonePath: '/dev/work', headline: 'Make board menus keyboard friendly' },
  { name: 'work-done', path: '/dev?view=done', phonePath: '/dev/work?view=done', headline: 'Open ticket links in a new tab' },
  { name: 'work-first-time', path: '/dev', phonePath: '/dev/work', query: 'state=empty', testId: 'dev-setup-doorway' },
  { name: 'work-history', path: '/dev', phonePath: '/dev/work', query: 'state=history', testId: 'dev-setup-doorway' },
  { name: 'menu', path: '/dev', headline: 'Needs you', phoneOnly: true, menu: true },
  { name: 'ticket-working', path: `/dev/work/${WORKING}`, headline: 'Where it runs' },
  { name: 'ticket-needs-you', path: `/dev/work/${APPROVAL}`, headline: 'Answer in T3 Code' },
  { name: 'session-log', path: `/dev/work/${WORKING}/sessions/t3-nes-413-implement`, headline: 'open it in T3 Code' },
  { name: 'machines', path: '/dev/machines', headline: 'Team machines' },
  { name: 'machines-no-t3', path: '/dev/machines', query: 't3=none', headline: 'No T3 Code is connected yet' },
  { name: 'machine-availability', path: `/dev/computers/${STUDIO}?view=availability`, headline: 'What this machine is' },
  { name: 'machine-paused', path: `/dev/computers/${LIBERATOR}?view=availability`, headline: 'Resume work' },
]
const address = (screen, width) => {
  const path = width === 390 && screen.phonePath ? screen.phonePath : screen.path
  return `${ADMIN_URL}/e2e/dev-work/index.html?path=${encodeURIComponent(path)}${screen.query ? `&${screen.query}` : ''}`
}

const admin = await startAdmin({ env: { NESSIE_DEV_WORK_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    // A pasted computer label must never reach the UUID-only Sessions transport.
    await page.goto(address({ path: '/dev/computers/studio-mac?view=sessions' }, width), { timeout: 120_000 })
    await page.locator('main').getByText('This computer is not available.', { exact: true }).waitFor()
    assert.equal(await page.locator('[data-session-catalog="studio-mac"]').count(), 0)

    await checkSessionRecovery(page, ADMIN_URL)
    const availability = SCREENS.find(screen => screen.name === 'machine-availability')
    await checkAvailability(page, address(availability, width))
    for (const screen of SCREENS) {
      if (screen.phoneOnly && width !== 390) continue
      await page.goto(address(screen, width), { timeout: 120_000 })
      const surface = screen.menu ? page.getByRole('navigation', { name: 'Dev' }) : page.locator('main')
      const target = screen.testId ? surface.getByTestId(screen.testId)
        : surface.getByText(screen.headline, { exact: false }).first()
      await target.waitFor({ timeout: 90_000 })
      if (screen.name === 'ticket-working') {
        await surface.getByText('example/web · nessie/keyboard-menu → main').first().waitFor()
        await surface.getByText('Configured · gpt-6.2-astra / high').first().waitFor()
        await surface.getByText('Last run · gpt-6.2-astra / —').first().waitFor()
        // Known counts, a minimum, and a count nobody reported are three different answers.
        const tokens = surface.getByTestId('dev-ticket-usage')
        await tokens.getByText('gpt-6.2-astra · high').first().waitFor()
        const words = await tokens.innerText()
        for (const word of ['18.4m', 'Failed: 1', 'Restarts: 2', 'at least 2.1m', 'Not reported', 'not counted: 4']) {
          assert.ok(words.includes(word), `tokens used says "${word}" at ${width}: ${words}`)
        }
        const cut = await tokens.locator('td').evaluateAll((cells) => cells
          .filter((cell) => cell.getBoundingClientRect().right > innerWidth).map((cell) => cell.innerText))
        assert.deepEqual(cut, [], `no count is cut off at ${width}`)
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page does not scroll sideways')
      }
      await page.waitForTimeout(400)
      await page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, `${screen.name}-${width}.png`) })
      if (screen.name === 'work-first-time' || screen.name === 'work-history') {
        const done = surface.getByRole('tab', { name: 'Done', exact: true })
        await done.click()
        const result = screen.name === 'work-history'
          ? surface.getByRole('button', { name: 'Open NES-408', exact: true })
          : surface.getByText('No ticket has finished development yet.', { exact: true })
        await result.waitFor()
        assert.equal(await surface.getAttribute('data-fixture-search'), '?view=done')
        assert.equal(await surface.getByTestId('dev-setup-doorway').count(), 0)
        await surface.getByRole('tab', { name: 'In progress', exact: true }).click()
        await surface.getByTestId('dev-setup-doorway').waitFor()
        assert.equal(await surface.getAttribute('data-fixture-search'), '')
        await done.click()
        await result.waitFor()
      }
      if (screen.name === 'work-done' || screen.name === 'work-history') {
        await surface.getByRole('button', { name: 'Open NES-408', exact: true }).click()
        const ticket = surface.getByTestId('dev-ticket')
        await ticket.getByText('Pull request merged', { exact: true }).waitFor()
        assert.equal(await ticket.getByLabel('Run only on', { exact: true }).isDisabled(), true)
        await ticket.getByRole('button', { name: 'Open Finish ticket links', exact: true }).click()
        const log = surface.getByTestId('dev-session-log')
        await log.getByText('Open ticket links in a new tab', { exact: true }).waitFor()
        await log.getByText('Closed', { exact: true }).waitFor()
      }
      if (screen.name === 'ticket-needs-you') {
        await surface.getByTestId('dev-ticket-usage').getByText('No counts yet.', { exact: false }).waitFor()
      }
    }
    assert.deepEqual(errors, [], `no page errors at ${width}`)
    await context.close()
  }

  // The controls, pressed as a person would press them.
  const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width: 1280 } })
  const page = await context.newPage()
  const main = page.locator('main')

  await page.goto(address({ path: '/fixture-ticket-writers' }, 1280), { timeout: 120_000 })
  await main.getByRole('button').filter({ hasText: 'nessie/keyboard-menu' }).click()
  await main.getByTestId('dev-ticket').waitFor()
  assert.equal(await main.getAttribute('data-fixture-path'), `/dev/work/${WORKING}`)

  // The menu lists the tickets waiting on the reader first, and opens one.
  await page.goto(address(SCREENS[0], 1280), { timeout: 120_000 })
  const nav = page.getByRole('navigation', { name: 'Dev' })
  await nav.getByText('Needs you', { exact: true }).waitFor({ timeout: 90_000 })
  await nav.getByTestId(`dev-ticket-${APPROVAL}`).click()
  await main.getByTestId('dev-ticket').waitFor()
  assert.equal(await main.getAttribute('data-fixture-path'), `/dev/work/${APPROVAL}`)

  // A machine's switch saves when it is pressed, and the page keeps what was chosen.
  await page.goto(address(SCREENS.find((screen) => screen.name === 'machine-availability'), 1280))
  const builds = main.getByRole('switch', { name: 'Builds may run on this machine' })
  await builds.waitFor({ timeout: 90_000 })
  assert.equal(await builds.getAttribute('aria-checked'), 'false')
  await builds.click()
  await main.getByRole('switch', { name: 'Builds may run on this machine', checked: true }).waitFor()

  // Pause all work says who paused it and offers Resume; Resume ends it.
  await page.getByRole('button', { name: 'Pause all work' }).click()
  await page.getByRole('menuitem', { name: 'For 1 hour' }).click()
  await main.getByTestId('dev-machine-paused').waitFor()
  await page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, 'machine-just-paused-1280.png') })
  await main.getByRole('button', { name: 'Resume work' }).click()
  await main.getByTestId('dev-machine-paused').waitFor({ state: 'detached' })

  // A ticket's machine is saved when it is chosen.
  await page.goto(address(SCREENS.find((screen) => screen.name === 'ticket-working'), 1280))
  const machine = main.getByLabel('Run only on', { exact: true })
  await machine.waitFor({ timeout: 90_000 })
  await machine.selectOption({ label: 'Any machine that can take it' })
  await page.waitForTimeout(300)
  assert.equal(await machine.inputValue(), '')
  await context.close()
  const london = await browser.newContext({ locale: 'en-GB', timezoneId: 'Europe/London', viewport: { height: 900, width: 1280 } })
  await checkPauseDurations(await london.newPage(), address(SCREENS.find(screen => screen.name === 'machine-availability'), 1280))
  await london.close()
  console.log(`dev-work: pictures in ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
