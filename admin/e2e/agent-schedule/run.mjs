import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkIntervalClock } from './interval-edit.mjs'

/**
 * The agent's Triggers tab, headless, at 1280 and 390 px
 * (docs/standards/done-schedules.md): nothing set up, live triggers only, live
 * with a few done one-offs, more done one-offs than a page holds, somebody who
 * does not manage the organisation, their own Personal Assistant, and an agent
 * conversation's Triggers tab.
 *
 * `--capture-only` takes the same shots and asserts nothing, so the states can
 * be photographed on a revision that predates the done list. Shots go to
 * `NESSIE_AGENT_SCHEDULE_EVIDENCE_DIR`, never into the checkout.
 */

const captureOnly = process.argv.includes('--capture-only')
const prefix = process.env.NESSIE_AGENT_SCHEDULE_SHOT_PREFIX ?? ''
const output = process.env.NESSIE_AGENT_SCHEDULE_EVIDENCE_DIR
  || resolve(homedir(), '.local/share/nessie/testing/agent-schedule', new Date().toISOString().replaceAll(/[:.]/g, '-'))
await mkdir(output, { recursive: true })

const AGENT_ID = '61000000-0000-4000-8000-000000000001'
const CHANNEL_ID = '61000000-0000-4000-8000-000000000002'
const THREAD_ID = '61000000-0000-4000-8000-000000000003'
const VIEWPORTS = [
  { name: 'desktop', options: { locale: 'en-GB', viewport: { height: 800, width: 1280 } } },
  { name: 'phone', options: { hasTouch: true, isMobile: true, locale: 'en-GB', viewport: { height: 844, width: 390 } } },
]

const panel = (page) => page.getByTestId('agent-trigger-panel')

/** Opens a scenario and waits for `ready`, the thing that shows it has drawn. */
const open = async (browser, options, query, ready = panel) => {
  const context = await browser.newContext(options)
  // Nothing leaves for a real API: the session read is the fixture's, anything else is not in it.
  await context.route('**/api/**', (route) => route.fulfill({
    body: '{"error":{"message":"not in fixture"}}', contentType: 'application/json',
    status: new URL(route.request().url()).pathname === '/api/auth/me' ? 401 : 404,
  }))
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  // A cold dev server transforms the whole fixture graph on the first page,
  // every locale catalogue included; on a busy machine that takes minutes.
  await page.goto(`${ADMIN_URL}/e2e/agent-schedule/index.html?${query}`, { timeout: 600_000 })
  await page.locator('[data-ready="true"]').waitFor({ timeout: 300_000 })
  await ready(page).first().waitFor()
  return { context, errors, page }
}

// Arrivals finish; a spinner on a running trigger never does, so it is not waited for.
const settle = async (page) => {
  await page.waitForFunction(() => document.getAnimations().every((animation) =>
    animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity))
  await page.waitForTimeout(200)
}
const shoot = async (page, name, viewport) => {
  await settle(page)
  await page.screenshot({ path: resolve(output, `${prefix}${name}-${viewport.options.viewport.width}.png`) })
}
/**
 * A second shot with a one-off that has run at the top of the view: on a phone
 * the done rows sit below the first screen, and on a revision that predates
 * the done list the same one-off is a full row further down.
 */
const shootDone = async (page, name, viewport, text) => {
  const target = page.getByText(text, { exact: true }).first()
  if (await target.count() === 0) return
  await target.evaluate((node) => node.scrollIntoView({ block: 'start' }))
  await page.mouse.wheel(0, -96)
  await shoot(page, `${name}-done`, viewport)
}
const FIRST_DONE = 'Your Guy scheduler acceptance 2026-10-31'
const state = (page) => page.evaluate(() => window.__agentScheduleFixture)
const noSidewaysScroll = async (page, label) => {
  const { inner, scroll } = await page.evaluate(() => ({
    inner: window.innerWidth, scroll: document.documentElement.scrollWidth,
  }))
  assert.ok(scroll <= inner, `${label}: the page scrolls sideways (${scroll} > ${inner})`)
}
const doneTable = (page) => page.getByTestId('agent-done-schedules')
const doneRows = (page) => doneTable(page).locator('tbody tr')
const liveRows = (page) => page.getByTestId('agent-trigger-row')
const top = async (locator) => (await locator.first().boundingBox())?.y ?? Number.NaN

/** No state of the tab shouts: every control is secondary or a link. */
const noPrimaryButton = async (page, label) =>
  assert.equal(await page.locator('.admin-button-primary').count(), 0, `${label}: no primary button`)

const memberPanel = async (page, label) => {
  assert.equal(await page.getByTestId('agent-trigger-create').count(), 0, `${label}: no trigger editor`)
  assert.equal(await page.getByTestId('agent-trigger-automations').count(), 0, `${label}: no admin inventory`)
  assert.equal(await liveRows(page).getByRole('button').count(), 0, `${label}: no row actions`)
  const { posted, reads } = await state(page)
  assert.deepEqual(posted, [], `${label}: no writes`)
  return reads.filter(path => path.includes('/triggers'))
}

const refusedPanel = async (page, label) => {
  await page.getByText('Only an organisation owner or admin can see and change what wakes Ondrej CTO.', { exact: true })
    .waitFor()
  assert.equal(await liveRows(page).count(), 0)
  assert.equal(await doneTable(page).count(), 0)
  assert.equal(await page.getByTestId('agent-trigger-ask').count(), 0)
  return memberPanel(page, label)
}

const scenarios = {
  empty: async (page, label) => {
    await page.getByText('Ondrej CTO has no triggers yet.', { exact: true }).waitFor()
    assert.equal(await doneTable(page).count(), 0, `${label}: no done list`)
    assert.equal(await liveRows(page).count(), 0)
    await page.getByRole('button', { name: 'Ask Ondrej CTO for a new schedule', exact: true }).waitFor()
    await page.getByRole('link', { name: 'See them in Automations', exact: true }).waitFor()
    await noPrimaryButton(page, label)
  },
  live: async (page, label) => {
    await liveRows(page).first().waitFor()
    assert.equal(await liveRows(page).count(), 5, `${label}: every live trigger, in full`)
    assert.equal(await doneTable(page).count(), 0, `${label}: nothing is done, so no done list`)
    assert.equal(await page.getByText('Recent deliveries').count(), 0, `${label}: deliveries are on the trigger's page`)
    const first = liveRows(page).first()
    await first.getByText('On', { exact: true }).waitFor()
    await first.getByText('Running', { exact: true }).waitFor()
    await first.getByText(/^Next run: .* · Last ran /).waitFor()
    assert.equal(await page.getByText('Next run: —').count(), 0, `${label}: a trigger with no next run states none`)
    // A manual trigger that never ran says so once, and has no next run to state.
    await liveRows(page).last().getByText('It has not run yet.', { exact: true }).waitFor()
    await noPrimaryButton(page, label)
  },
  mixed: async (page, label) => {
    await doneTable(page).waitFor()
    assert.equal(await liveRows(page).count(), 5)
    assert.equal(await doneRows(page).count(), 4, `${label}: four done one-offs, one line each`)
    assert.ok(await top(liveRows(page)) < await top(doneTable(page)), `${label}: live schedules sit above the done ones`)
    const finished = doneRows(page).first()
    await finished.getByText('Your Guy scheduler acceptance 2026-10-31', { exact: true }).waitFor()
    assert.equal(await finished.getByText('On', { exact: true }).count(), 0, `${label}: a done one-off is not On`)
    assert.equal(await finished.getByRole('button', { name: /^(Run now|Pause|Resume|Edit)$/ }).count(), 0,
      `${label}: a done one-off offers nothing its routes would refuse`)
    assert.equal(await page.getByText('One-off (no run scheduled)').count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Next page', exact: true }).count(), 0,
      `${label}: four rows need no pager`)
    await noPrimaryButton(page, label)
  },
  member: async (page, label) => {
    const reads = await refusedPanel(page, label)
    assert.ok(reads.includes(`/api/v1/workflows/agents/${AGENT_ID}/triggers?state=live`),
      `${label}: the agent page checks for the member’s own schedules`)
    assert.ok(reads.every(path => path.startsWith(`/api/v1/workflows/agents/${AGENT_ID}/triggers`)))
  },
  'member-room': async (page, label) => {
    assert.deepEqual(await refusedPanel(page, label), [], `${label}: no trigger read for a shared room`)
  },
  'member-empty': async (page, label) => {
    await page.getByText('Ondrej CTO has no triggers yet.', { exact: true }).waitFor()
    assert.equal(await liveRows(page).count(), 0)
    assert.equal(await doneTable(page).count(), 0)
    await page.getByRole('button', { name: 'Ask Ondrej CTO for a new schedule', exact: true }).waitFor()
    await memberPanel(page, label)
  },
  'member-dm': async (page, label) => {
    await doneTable(page).getByRole('button', { name: `Open ${FIRST_DONE}`, exact: true }).waitFor()
    await liveRows(page).getByRole('link', { name: 'Morning delivery check', exact: true }).waitFor()
    assert.equal(await liveRows(page).count(), 1)
    assert.equal(await doneRows(page).count(), 1)
    await memberPanel(page, label)
  },
  'pa-member': async (page, label) => {
    await doneTable(page).waitFor()
    assert.equal(await liveRows(page).count(), 3)
    assert.equal(await liveRows(page).getByRole('button').count(), 0, `${label}: rows are read-only for a member`)
    assert.equal(await doneTable(page).getByRole('button', { name: /^Open / }).count(), 0,
      `${label}: a member is not sent to a trigger page they cannot read`)
    const addEmail = page.getByRole('button', { name: 'Add an “Email received” trigger', exact: true })
    await addEmail.waitFor()
    assert.equal(await page.getByTestId('agent-trigger-automations').count(), 0,
      `${label}: Automations is an owner's or admin's page`)
    // The assistant is asked for the two kinds it sets up itself.
    assert.match(await page.getByTestId('agent-trigger-ask-here').innerText(),
      /^To add a schedule or an “Email received” trigger, ask .+ in this conversation.$/u, label)
    await noPrimaryButton(page, label)
    await addEmail.click()
    const dialog = page.getByRole('dialog', { name: 'Create a trigger' })
    const mailbox = dialog.getByLabel('Mailbox', { exact: true })
    await mailbox.selectOption({ label: 'Business · business@example.test' })
    assert.equal(await mailbox.locator('option').count(), 2, `${label}: prompt and one personal mailbox`)
    assert.equal(await dialog.locator('#trigger-internal-event').count(), 0, `${label}: email only`)
    assert.equal(await dialog.getByLabel('Channel', { exact: true }).count(), 0, `${label}: no shared destination`)
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    assert.deepEqual((await state(page)).posted, [], `${label}: closing the draft sets up no trigger`)
  },
  conversation: async (page, label) => {
    await doneTable(page).waitFor()
    await page.getByText('To add a schedule, ask Ondrej CTO in this conversation.', { exact: true }).waitFor()
    assert.equal(await doneRows(page).count(), 3, `${label}: only this conversation's done one-offs`)
    const reads = (await state(page)).reads.filter((path) => path.includes('/triggers/done'))
    assert.ok(reads.length > 0 && reads.every((path) => path.includes(`threadId=${THREAD_ID}`)),
      `${label}: the conversation is a filter the read asks for`)
    await noPrimaryButton(page, label)
  },
}

const paged = async (browser, viewport, host) => {
  const label = `paged ${host} ${viewport.name}`
  const { context, errors, page } = await open(browser, viewport.options, `scenario=paged&host=${host}`)
  try {
    // A revision that predates the done list draws the same one-offs as full rows.
    const row = (number) => (captureOnly ? page : doneTable(page))
      .getByText(`One-off reminder ${number}`, { exact: true })
    const next = page.getByRole('button', { name: 'Next page', exact: true })
    await row(1).waitFor()
    await shoot(page, `paged-${host}`, viewport)
    await shootDone(page, `paged-${host}`, viewport, 'One-off reminder 1')
    if (captureOnly) return
    assert.equal(await doneRows(page).count(), 25, `${label}: one page of done one-offs`)
    await page.getByText('1–25 of 63', { exact: true }).waitFor()
    assert.equal(await liveRows(page).count(), 5)
    await next.click()
    await row(26).waitFor()
    assert.equal(await row(1).count(), 0)
    assert.equal(await liveRows(page).count(), 5, `${label}: every live trigger is still shown on page two`)
    assert.ok(await top(liveRows(page)) < await top(doneTable(page)), `${label}: live stays on top on page two`)
    await shoot(page, `paged-${host}-page-2`, viewport)
    await shootDone(page, `paged-${host}-page-2`, viewport, 'One-off reminder 26')
    await page.getByRole('button', { name: 'Previous page', exact: true }).click()
    await row(1).waitFor()
    await page.getByRole('combobox', { name: 'Items per page' }).selectOption('10')
    await row(10).waitFor()
    assert.equal(await doneRows(page).count(), 10)
    await next.click()
    await row(11).waitFor()
    // A fresh mount keeps the chosen size. (The fixture's router is in memory,
    // so the page position, which lives in the address, starts again here.)
    await page.reload()
    await page.locator('[data-ready="true"]').waitFor()
    await row(1).waitFor()
    assert.equal(await page.getByRole('combobox', { name: 'Items per page' }).inputValue(), '10')
    assert.equal(await doneRows(page).count(), 10)
    await next.click()
    await row(11).waitFor()
    const reads = (await state(page)).reads
    const doneReads = reads.filter((path) => path.includes('/triggers/done'))
    assert.ok(doneReads.every((path) => [10, 25, 50, 100]
      .includes(Number(new URL(path, page.url()).searchParams.get('limit')))), `${label}: every done read is bounded`)
    assert.ok(reads.filter((path) => /\/triggers(\/activity)?(\?|$)/.test(path))
      .every((path) => path.includes('state=live')), `${label}: the unpaged reads ask for live triggers only`)
    assert.ok(reads.every((path) => !path.includes('/history')), `${label}: no per-row delivery read`)
    if (host === 'tab') {
      // The pager is the page's footer: in view however far the body scrolls.
      for (const scrollTop of [0, 100_000]) {
        await page.locator('.admin-page-body').evaluate((node, value) => { node.scrollTop = value }, scrollTop)
        const bounds = await next.boundingBox()
        assert.ok(bounds && bounds.y >= 0 && bounds.y + bounds.height <= viewport.options.viewport.height,
          `${label}: the pager stays in view at scroll ${scrollTop}`)
      }
    }
    await noSidewaysScroll(page, label)
    await noPrimaryButton(page, label)
    assert.deepEqual(errors, [], label)
    console.log(`${label}: bounded pages, live on top, reload and footer passed`)
  } catch (error) {
    await page.screenshot({ path: resolve(output, `${prefix}paged-${host}-${viewport.name}-failure.png`) })
    throw error
  } finally { await context.close() }
}

/** Where each doorway leads, for the person who presses it. */
const doorways = async (browser, viewport) => {
  const label = `doorways ${viewport.name}`
  {
    const { context, errors, page } = await open(browser, viewport.options, 'scenario=mixed')
    await doneRows(page).first().click()
    await page.getByTestId('arrived').waitFor()
    assert.match((await state(page)).location, /^\/admin\/automations\/triggers\/61000000-/,
      `${label}: a done row opens the trigger's own page`)
    assert.deepEqual(errors, [], label)
    await context.close()
  }
  {
    const { context, errors, page } = await open(browser, viewport.options, 'scenario=live')
    await page.getByRole('button', { name: 'Ask Ondrej CTO for a new schedule', exact: true }).click()
    await page.getByTestId('arrived').waitFor()
    const { location, posted } = await state(page)
    assert.equal(location, `/channels/${CHANNEL_ID}`, `${label}: asking opens the conversation with the agent`)
    assert.deepEqual(posted.at(-1)?.body?.agentIds, [AGENT_ID], `${label}: the conversation is with this agent`)
    assert.deepEqual(errors, [], label)
    await context.close()
  }
  {
    const { context, errors, page } = await open(browser, viewport.options, 'scenario=conversation')
    await page.getByRole('button', { name: 'Add a trigger yourself', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Create a trigger' })
    await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
    const name = dialog.locator('#trigger-name')
    const message = dialog.locator('#trigger-name-error')
    await message.waitFor()
    assert.equal(await name.getAttribute('aria-invalid'), 'true')
    assert.equal(await name.getAttribute('aria-describedby'), 'trigger-name-error')
    assert.ok(await name.evaluate(input => input === document.activeElement))
    await name.fill('Weekly summary')
    await message.waitFor({ state: 'hidden' })
    assert.deepEqual((await state(page)).posted, [])
    assert.deepEqual(errors, [], label)
    await context.close()
  }
  console.log(`${label}: done row, ask and form doorways passed`)
}

// A fresh server from this checkout by default, so the run proves this
// checkout's code. `NESSIE_AGENT_SCHEDULE_REUSE_SERVER=1` adopts one already on
// the port, for repeated runs against a server the same checkout started.
/**
 * The two other screens that word a trigger's state: Automations › Schedules
 * and triggers, and a done one-off's own page. Each reads Done from the record,
 * as the Triggers tab does.
 */
const otherScreens = async (browser, viewport) => {
  const label = `other screens ${viewport.name}`
  const named = (text) => (page) => page.getByText(text, { exact: true })
  {
    const { context, errors, page } = await open(browser, viewport.options, 'scenario=automations', named(FIRST_DONE))
    const row = page.locator('tbody tr').filter({ hasText: FIRST_DONE })
    await shoot(page, 'automations', viewport)
    await shootDone(page, 'automations', viewport, FIRST_DONE)
    if (!captureOnly) {
      await row.getByText('Done', { exact: true }).waitFor()
      assert.equal(await row.getByText('On', { exact: true }).count(), 0, `${label}: a done one-off is not On`)
      await row.getByTestId('trigger-last-run').waitFor()
      assert.equal(await row.getByTestId('trigger-next-run').count(), 0, `${label}: it states no next run`)
      await noSidewaysScroll(page, label)
      assert.deepEqual(errors, [], label)
    }
    await context.close()
  }
  if (!captureOnly) {
    // The Done filter is in the address, as the status strip writes it.
    const { context, errors, page } = await open(browser, viewport.options, 'scenario=automations&status=done',
      named(FIRST_DONE))
    await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 4)
    assert.equal(await page.getByText('Morning delivery check', { exact: true }).count(), 0,
      `${label}: the Done filter lists done one-offs only`)
    assert.ok((await state(page)).reads.some((path) => path.startsWith('/api/v1/workflows/triggers?') && path.includes('status=done')),
      `${label}: the filter is the server's`)
    await shoot(page, 'automations-done-filter', viewport)
    assert.deepEqual(errors, [], label)
    await context.close()
  }
  for (const [made, name] of [['agent', FIRST_DONE], ['editor', 'Remind Jakub about the Kelpie release']]) {
    const { context, errors, page } = await open(browser, viewport.options, `scenario=trigger-page&made=${made}`,
      (opened) => opened.getByRole('heading', { name }))
    await shoot(page, `trigger-page-${made}`, viewport)
    if (!captureOnly) {
      await page.getByText('Done', { exact: true }).first().waitFor()
      for (const action of ['Run now', 'Pause', 'Resume']) {
        assert.equal(await page.getByRole('button', { name: action, exact: true }).count(), 0,
          `${label}: a done one-off made by the ${made} offers no ${action}`)
      }
      assert.equal(await page.getByText('Next run', { exact: true }).count(), 0, `${label}: no next run is stated`)
      await noSidewaysScroll(page, label)
      assert.deepEqual(errors, [], label)
    }
    await context.close()
  }
  if (!captureOnly) console.log(`${label}: Automations and the trigger page read Done`)
}

const intervalValidation = async (browser, viewport) => {
  const { context, errors, page } = await open(browser, { ...viewport.options, timezoneId: 'UTC' },
    'scenario=live&clock=hold')
  try {
    const row = liveRows(page).filter({ hasText: 'Disk space watch' })
    await row.getByRole('button', { name: 'Edit', exact: true }).click()
    const minutes = page.locator('#trigger-interval-minutes')
    await minutes.fill('1.9')
    await minutes.blur()
    const message = page.locator('#trigger-interval-minutes-error')
    await message.waitFor()
    assert.equal(await minutes.getAttribute('aria-describedby'), 'trigger-interval-minutes-error')
    assert.equal(await minutes.getAttribute('aria-invalid'), 'true')
    assert.deepEqual((await state(page)).posted, [])
    await minutes.fill('1e2')
    await minutes.blur()
    await message.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => window.__agentScheduleFixture.posted.length > 0)
    const { posted } = await state(page)
    assert.deepEqual(posted.map(entry => entry.body.config.interval_minutes), [100])
    await checkIntervalClock(page)
    assert.deepEqual(errors, [])
  } finally { await context.close() }
}

const manualAccess = async (browser, viewport) => {
  for (const mode of ['on', 'paused', 'private']) {
    const { context, errors, page } = await open(browser, viewport.options, `scenario=trigger-page&manual=${mode}`,
      opened => opened.getByRole('heading', { name: 'Run the weekly retro' }))
    try {
      const expected = mode === 'private'
        ? 'Private. Only you see it, and it runs with your access to files and connected accounts.'
        : 'Team-wide. Run now uses the agent’s access in this team.'
      await page.getByText(expected, { exact: true }).waitFor()
      await page.getByText('Fires only when started manually', { exact: true }).waitFor()
      assert.equal(await page.getByText(/Automatic runs/).count(), 0)
      assert.deepEqual((await state(page)).posted, [])
      await noSidewaysScroll(page, `manual ${mode} ${viewport.name}`)
      assert.deepEqual(errors, [])
    } finally { await context.close() }
  }
}

const actionRecovery = async (browser, viewport) => {
  for (const detail of [false, true]) {
    const target = 'Disk space watch'
    const ready = detail ? page => page.getByRole('heading', { name: target })
      : page => liveRows(page).filter({ hasText: target })
    const query = `scenario=${detail ? 'trigger-page' : 'live'}&actions=retry`
    const { context, errors, page } = await open(browser, viewport.options, query, ready)
    try {
      const scope = detail ? page : ready(page)
      const button = name => scope.getByRole('button', { name, exact: true })
      await button('Run now').click()
      const firing = button('Firing…')
      await firing.waitFor()
      assert.ok(await firing.isDisabled(), 'Run now cannot be submitted twice')
      await firing.evaluate(node => node.click())
      if (!detail) {
        assert.ok(await button('Pause').isDisabled())
        assert.ok(await button('Edit').isDisabled())
        const other = liveRows(page).filter({ hasText: 'Friday release reminder' })
        assert.ok(await other.getByRole('button', { name: 'Resume', exact: true }).isEnabled())
      }
      await page.evaluate(() => window.__agentScheduleFixture.releaseFire())
      await button('Run now').waitFor()
      const fired = page.getByText(/^Trigger fired/)
      if (detail) await fired.waitFor()
      assert.equal((await state(page)).posted.filter(entry => entry.path.endsWith('/fire')).length, 1)
      // The narrow header may move Pause to its overflow menu.
      const pressPause = async () => {
        if (await button('Pause').isVisible()) return button('Pause').click()
        await page.getByRole('button', { name: 'More page actions' }).click()
        await page.getByRole('menuitem', { name: 'Pause', exact: true }).click()
      }
      await pressPause()
      const failure = scope.getByRole('alert').filter({ hasText: 'It could not be turned off.' })
      await failure.waitFor()
      assert.equal(await fired.count(), 0, 'a failed Pause replaces the previous Run now result')
      await pressPause()
      await failure.waitFor({ state: 'hidden' })
      await scope.getByText('Turned off', { exact: true }).first().waitFor()
      assert.equal((await state(page)).posted.filter(entry => entry.path.endsWith('/pause')).length, 2)
      assert.equal(await page.locator('.notification-toast').count(), 0, 'the inline Pause failure is shown once')
      assert.deepEqual(errors, [])
    } finally { await context.close() }
  }
}

const server = await startAdmin({ reuseExisting: process.env.NESSIE_AGENT_SCHEDULE_REUSE_SERVER === '1' })
let browser
try {
  browser = await launchBrowser()
  for (const viewport of VIEWPORTS) {
    for (const [name, check] of Object.entries(scenarios)) {
      const label = `${name} ${viewport.name}`
      const { context, errors, page } = await open(browser, viewport.options, `scenario=${name}`)
      try {
        // Each state's own content has arrived before it is photographed.
        if (!captureOnly) await check(page, label)
        else await page.waitForLoadState('networkidle')
        await shoot(page, name, viewport)
        await shootDone(page, name, viewport, FIRST_DONE)
        if (!captureOnly) {
          await noSidewaysScroll(page, label)
          assert.deepEqual(errors, [], label)
          console.log(`${label}: passed`)
        }
      } catch (error) {
        await page.screenshot({ path: resolve(output, `${prefix}${name}-${viewport.name}-failure.png`) })
        throw error
      } finally { await context.close() }
    }
    await paged(browser, viewport, 'panel')
    await otherScreens(browser, viewport)
    if (!captureOnly) {
      await paged(browser, viewport, 'tab')
      await doorways(browser, viewport)
      await intervalValidation(browser, viewport)
      await manualAccess(browser, viewport)
      await actionRecovery(browser, viewport)
    }
  }
  console.log(`Agent schedule evidence: ${output}`)
} finally { await browser?.close(); await stopProcess(server) }
