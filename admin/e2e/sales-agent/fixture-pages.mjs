// The sales agent's screens that live on fixture pages rather than in the
// Clients shell: a hired Sales Director's About tab with its "Getting
// started" list, an agent's Access tab with its Clients channels (agent-setup
// fixture, `&page=1`), and the Outbox for a reader who cannot change messages
// beside one who can (outbox fixture).
import { join } from 'node:path'

import { assert } from '../comms/meta-harness.mjs'
import { adminUrl } from '../connected-mail/servers.mjs'

const AGENT = '71000000-0000-4000-8000-000000000005' // agent-setup/fixture-data.ts → AGENT_ID
const PROFILE = `/admin/agents/${AGENT}`
const LANGUAGE = { 'en-GB': 'en-GB', cs: 'cs', de: 'de' }

export const openFixtureContext = async (browser, { height, locale = 'en-GB', width }) => {
  const context = await browser.newContext({
    deviceScaleFactor: 1, hasTouch: width < 600, locale, reducedMotion: 'reduce', timezoneId: 'Europe/London',
    viewport: { height, width },
  })
  await context.addInitScript((language) => { localStorage.setItem('nessie.language', language) }, LANGUAGE[locale])
  context.setDefaultTimeout(60_000)
  context.setDefaultNavigationTimeout(300_000)
  return context
}

const capture = (page, shots, errors) => async (name, target) => {
  if (target) await target.evaluate((element) => element.scrollIntoView({ block: 'start' }))
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(400)
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) {
    errors.push(`${name}: the page scrolls sideways`)
  }
  await page.screenshot({ animations: 'disabled', path: join(shots, `${name}.png`) })
}

/** The address a setup row opens, or null: the row is the link itself, or holds one. */
const rowHref = (page, step) => page.locator(`[data-setup-step="${step}"]`).evaluate((row) =>
  (row.closest('a') ?? row.querySelector('a'))?.getAttribute('href') ?? null)

const watch = (page, errors) => {
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
}

/** Screens 2 and 5 at one width and language. */
export const walkAgentPage = async (context, { label, locale = 'en-GB', shots }) => {
  const errors = []
  const page = await context.newPage()
  watch(page, errors)
  const suffix = locale === 'en-GB' ? '' : `-${locale}`
  const shot = capture(page, shots, errors)
  const open = async (at, extra) => {
    await page.goto(`${adminUrl}/e2e/agent-setup/index.html?navigation=1&page=1&levels=three&at=${
      encodeURIComponent(at)}&${extra}`)
    await page.locator('[data-testid^="agent-tab-"]').first().waitFor({ timeout: 300_000 })
    const closeDesigner = page.getByRole('button', { exact: true, name: 'Close Agent Designer' })
    if (await closeDesigner.isVisible().catch(() => false)) await closeDesigner.click()
  }
  const unanswered = () => page.evaluate(() => window.__agentSetupFixture?.unanswered ?? [])

  // Getting started, as a manager: done and not done rows, a lapsed role, research to turn on.
  await open(PROFILE, 'recruit=manager')
  const list = page.locator('[data-setup-step]')
  await list.first().waitFor()
  assert(await list.count() === 6, `six setup rows, found ${await list.count()}`)
  assert(await page.locator('[data-setup-step="clients_role"]').getAttribute('data-setup-done') === 'false',
    'the lapsed role is not done')
  if (locale === 'en-GB') {
    await page.getByText('Its role on a Clients channel needs renewing: open the channel and renew it').waitFor()
    const lapsed = await rowHref(page, 'clients_role')
    assert(lapsed === '/comms/accounts/73000000-0000-4000-8000-000000000023', `the lapsed role opens its channel: ${lapsed}`)
  }
  await shot(`${label}-about-setup-manager${suffix}`, page.locator('[data-setup-step]').first().locator('xpath=ancestor::section[1]'))
  // As a member: the steps someone else must do say who, and link nowhere.
  await open(PROFILE, 'recruit=member')
  await list.first().waitFor()
  if (locale === 'en-GB') await page.getByText('Ask a team owner or admin to add it to a project’s conversation').waitFor()
  assert(await rowHref(page, 'project_channel') === null, 'a step the reader cannot do has no link')
  await shot(`${label}-about-setup-member${suffix}`, page.locator('[data-setup-step]').first().locator('xpath=ancestor::section[1]'))
  if (locale === 'en-GB') {
    // Every step done: one line, once.
    await open(PROFILE, 'recruit=ready')
    await page.getByTestId('recruit-setup-ready').waitFor()
    await shot(`${label}-about-setup-ready`, page.getByTestId('recruit-setup-ready'))
    await open(PROFILE, 'recruit=ready')
    await page.locator('#agent-name').waitFor()
    await page.waitForTimeout(500)
    assert(await page.getByTestId('recruit-setup-ready').count() === 0, 'the ready line shows once per viewer')
    // An agent that is no recruit has no list.
    await open(PROFILE, '')
    await page.locator('#agent-name').waitFor()
    assert(await page.locator('[data-setup-step]').count() === 0, 'an ordinary agent has no Getting started')

    // Screen 5: the Access tab's Clients channels, in each state.
    const section = page.getByRole('heading', { name: 'Clients channels', exact: true })
    await open(`${PROFILE}?tab=access`, 'clientsChannels=mixed')
    const rows = page.getByTestId('agent-clients-channels').locator('li')
    await rows.first().waitFor()
    assert(await rows.count() === 5, `five channels, found ${await rows.count()}`)
    await page.getByText('Answers from: Help centre, Delivery prices').waitFor()
    await page.getByText('12 of 200 automatic replies today', { exact: false }).waitFor()
    assert(await page.getByTestId('agent-clients-channel-problem').count() === 2, 'the read-only and lapsed rows say so')
    await shot(`${label}-access-clients-channels`, section)
    await open(`${PROFILE}?tab=access`, 'clientsChannels=loading')
    // The skeleton names itself to assistive technology only.
    await page.getByLabel('Loading Clients channels…').waitFor()
    await shot(`${label}-access-clients-channels-loading`, section)
    await open(`${PROFILE}?tab=access`, 'clientsChannels=error')
    await page.getByText('Clients channels couldn’t be loaded.').waitFor()
    await page.getByText('Clients channels couldn’t be loaded.').getByRole('button').waitFor()
    await shot(`${label}-access-clients-channels-error`, section)
    await open(`${PROFILE}?tab=access`, 'clientsChannels=none')
    await page.getByTestId('agent-clients-channels-empty').waitFor()
    await shot(`${label}-access-clients-channels-empty`, section)
  }
  const missed = (await unanswered()).filter((path) => /recruits|clients-channels/.test(path))
  assert(missed.length === 0, `unanswered sales reads: ${missed.join(', ')}`)
  await page.close()
  assert(errors.length === 0, `${label}${suffix} agent page:\n${errors.join('\n')}`)
}

const OUTBOX = {
  email: '/comms/outbox/00000000-0000-4000-8000-0000000000c1',
  scheduled: '/comms/outbox/00000000-0000-4000-8000-0000000000c7?view=scheduled',
}

/** Screen 6: the same Outbox messages for a reader who can send and one who can only read. */
export const walkOutbox = async (context, { label, shots }) => {
  const errors = []
  const page = await context.newPage()
  watch(page, errors)
  const shot = capture(page, shots, errors)
  const see = (text) => page.locator('main').getByText(text, { exact: false }).locator('visible=true').first()
    .waitFor({ timeout: 300_000 })
  for (const [name, path] of Object.entries(OUTBOX)) {
    await page.goto(`${adminUrl}/e2e/outbox/index.html?path=${encodeURIComponent(path)}`)
    await see(name === 'email' ? 'Why Rush Sales chose them' : 'scheduled by Alex Example')
    await shot(`${label}-outbox-${name}-can-send`)
    await page.goto(`${adminUrl}/e2e/outbox/index.html?path=${encodeURIComponent(path)}&state=readonly`)
    await see('You can read these messages.')
    for (const control of ['Send email', 'Don’t send', 'Schedule…', 'Send back to agent…', 'Cancel schedule']) {
      assert(await page.getByRole('button', { name: control, exact: true }).count() === 0,
        `${name}: a reader who cannot change it is not offered ${control}`)
    }
    assert(await page.getByText('Cancel the schedule', { exact: false }).count() === 0,
      `${name}: a reader who cannot change it is not told to cancel the schedule`)
    if (name === 'email') {
      assert(await page.getByRole('textbox', { name: 'Subject' }).count() === 0, 'the subject is shown as text, not a field')
    }
    await shot(`${label}-outbox-${name}-read-only`)
  }
  await page.close()
  assert(errors.length === 0, `${label} outbox:\n${errors.join('\n')}`)
}
