import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { walkTemplateAndApproval } from './template-flow.mjs'
import { walkBatchFields } from './batch-fields-flow.mjs'
import { walkBatchChoices } from './batch-choices.mjs'
import { verifyPeopleResults } from '../comms/people-results.mjs'

/**
 * Pictures of Clients › Outreach over a mocked API at 1280 and 390 px — the
 * home in each state, a batch in every status, the review dialog, the cancel
 * dialog, and the two doorways on other pages (a conversation's "Sent in" line
 * and a person's Marketing & messages section) — then the journeys a person
 * makes: a new batch from the menu, a review that reads the list and sends, a
 * send that finds the list moved and reads it again, and a paused batch resumed.
 * Each screen must render its headline without a page error; the mocked API
 * throws one for any request the contract would refuse.
 */
const output = resolve(process.env.OUTREACH_SHOTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/outreach'))
const FIXTURE = `${ADMIN_URL}/e2e/outreach/index.html`
const page = (path, query = '') => `path=${encodeURIComponent(path)}${query ? `&${query}` : ''}`
const batch = (serial) => `/comms/outreach/batches/40000000-0000-4000-8000-${String(serial).padStart(12, '0')}`
const HOME = '/comms/outreach'
const DRAFT = batch(1)
const PROPOSED = batch(2)
const SCHEDULED = batch(3)
const SENDING = batch(4)
const PAUSED = batch(5)
const SENT = batch(6)
const CANCELLED = batch(7)

/** `open` presses a button after the screen loads, so a dialog is pictured without a switch of its own. */
const SCREENS = [
  { headline: 'Saturday closure', name: 'home-batches', query: page(HOME) },
  { headline: 'Saturday closure', name: 'home-batches-no-help', query: page(HOME, 'help=0') },
  { headline: 'Send one message to many people', name: 'home-first-time', query: page(HOME, 'state=empty') },
  // The batches never arrive: the header stands over the rows' frame (the help rail is a closed drawer on a phone).
  { headline: 'Outreach', name: 'home-loading', query: page(HOME, 'state=loading') },
  { headline: 'The batches could not be loaded', name: 'home-failed', query: page(HOME, 'state=failing&help=0') },
  { dialog: 'It is saved as a draft', name: 'dialog-new-batch', open: 'New batch', query: page(HOME, 'help=0') },
  { headline: 'Check before sending', name: 'batch-draft', query: page(DRAFT) },
  { headline: 'An agent proposed this batch', name: 'batch-proposed', query: page(PROPOSED) },
  { headline: 'Cancel it to change anything', name: 'batch-scheduled', query: page(SCHEDULED) },
  { headline: 'Sent to 38 of 120', name: 'batch-sending', query: page(SENDING) },
  { headline: 'not enough SMS credit', name: 'batch-paused-credits', query: page(PAUSED) },
  { headline: 'Unconfirmed means', name: 'batch-sent', query: page(SENT) },
  { headline: 'The provider refused it', name: 'batch-sent-failed', query: page(`${SENT}?show=failed`) },
  { headline: 'this batch was cancelled', name: 'batch-cancelled', query: page(CANCELLED) },
  { headline: 'does not exist any more', name: 'batch-gone', query: page(batch(999)) },
  { dialog: 'Reading the list: 20 of 42', name: 'dialog-review-reading', open: 'Review…', query: page(DRAFT, 'state=reading') },
  { dialog: 'Send to 40 people', name: 'dialog-review', open: 'Review…', query: page(DRAFT) },
  { dialog: 'Nothing has been sent', menu: 'Cancel batch', name: 'dialog-cancel', query: page(DRAFT) },
  { dialog: 'will stop', menu: 'Stop sending', name: 'dialog-stop', query: page(SENDING) },
  { headline: 'October news', name: 'doorway-conversation', query: page('/fixture/conversation') },
  { headline: 'Outreach batches they got', name: 'doorway-record', query: page('/fixture/record') },
]

const only = process.env.OUTREACH_ONLY?.split(',').map((name) => name.trim()).filter(Boolean) ?? []
const screens = only.length > 0 ? SCREENS.filter((screen) => only.includes(screen.name)) : SCREENS
const flow = process.env.OUTREACH_FLOW ?? 'all'
const widths = (process.env.OUTREACH_WIDTHS ?? '1280,390').split(',').map(Number)
const FIRST_LOAD_MS = Number(process.env.OUTREACH_FIRST_LOAD_MS ?? 900_000)
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_UI_CATALOG_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
let shots = 0
const shoot = async (tab, name, options = {}) => {
  await tab.waitForTimeout(400)
  await tab.screenshot({ animations: 'disabled', path: resolve(output, name), ...options })
  shots += 1
}
/** Presses a page button by its name; a narrow header folds its actions into More. */
const press = async (tab, name) => {
  const button = tab.locator('main').getByRole('button', { exact: true, name }).first()
  if (await button.count() > 0) return button.click()
  await tab.locator('main').getByRole('button', { name: 'More' }).first().click()
  return tab.getByRole('menuitem', { exact: true, name }).click()
}
const fromMenu = async (tab, name) => {
  await tab.locator('main').getByRole('button', { name: 'More' }).first().click()
  await tab.getByRole('menuitem', { exact: true, name }).click()
}
const see = (tab, text, timeout = 60_000) =>
  tab.locator('main').getByText(text, { exact: false }).locator('visible=true').first().waitFor({ timeout })
const inDialog = (tab, text) => tab.getByRole('dialog').getByText(text, { exact: false }).first().waitFor({ timeout: 60_000 })
const open = (tab, path, query = '') => tab.goto(`${FIXTURE}?${page(path, query)}`, { timeout: 300_000 })

try {
  await mkdir(output, { recursive: true })
  for (const width of widths) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', timezoneId: 'Europe/London',
      viewport: { height: 900, width } })
    const tab = await context.newPage()
    const errors = []
    tab.on('pageerror', (error) => { errors.push(String(error)); console.error(`page error at ${width}px: ${String(error)}`) })
    for (const [index, screen] of screens.entries()) {
      // A cold Vite pre-bundles on the first request, which on a busy disk can take many minutes once.
      await tab.goto(`${FIXTURE}?${screen.query}`, { timeout: index === 0 ? FIRST_LOAD_MS : 300_000 })
      if (screen.open || screen.menu) {
        await tab.locator('main').getByRole('heading', { level: 1 }).first().waitFor({ timeout: 120_000 })
        await tab.locator('main').getByRole('button').filter({ hasText: /\S/ }).first().waitFor({ timeout: 120_000 })
        await tab.waitForTimeout(600)
        if (screen.open) await press(tab, screen.open)
        else await fromMenu(tab, screen.menu)
        await inDialog(tab, screen.dialog)
      } else {
        try {
          await see(tab, screen.headline, 120_000)
        } catch (error) {
          await shoot(tab, `${screen.name}-failed-${width}.png`, { fullPage: true })
          throw error
        }
      }
      await shoot(tab, `${screen.name}-${width}.png`, { fullPage: !screen.open && !screen.menu })
      if (screen.name === 'home-batches') {
        const doorway = tab.getByRole('button', { name: 'Open Saturday closure', exact: true })
        const box = await doorway.boundingBox()
        assert.ok(box && box.x >= 0 && box.x + box.width <= width, 'batch doorway fits the viewport')
      }
    }

    if (screens.some(screen => screen.name === 'batch-sent')) {
      await verifyPeopleResults({ tab, width, list: 'outreach', open: () => open(tab, SENT, 'state=late-people') })
    }
    if (flow === 'choices' || flow === 'all') await walkBatchChoices({ draft: DRAFT, open, tab })
    if (!['0', 'templates', 'fields', 'choices'].includes(flow)) {
      // A colleague changes a different field before our first save. Retry must keep both changes.
      await open(tab, DRAFT, 'state=save-conflict')
      await see(tab, 'Ready to review.')
      const purpose = tab.getByRole('combobox', { name: 'Purpose' })
      const wording = tab.getByRole('textbox', { name: /^Message/ })
      await purpose.selectOption('marketing')
      await see(tab, 'Someone else changed this batch.')
      assert.equal(await purpose.inputValue(), 'service')
      assert.equal(await wording.inputValue(), 'New opening hours from another editor.')
      await tab.getByRole('alert').getByRole('button', { name: 'Retry' }).click()
      await tab.getByRole('status').filter({ hasText: /^Saved$/ }).waitFor()
      await see(tab, 'Ready to review.')
      assert.equal(await purpose.inputValue(), 'marketing')
      assert.equal(await wording.inputValue(), 'New opening hours from another editor.')
      assert.ok(await tab.getByRole('button', { exact: true, name: 'Review…' }).isEnabled())

      // A first batch from the home: name, list and words, then its page.
      await open(tab, HOME, 'help=0')
      await see(tab, 'Saturday closure')
      await press(tab, 'New batch')
      const dialog = tab.getByRole('dialog')
      await dialog.getByRole('button', { name: 'Create draft' }).click()
      await dialog.getByRole('alert').first().waitFor()
      await shoot(tab, `dialog-new-batch-empty-submit-${width}.png`)
      await dialog.getByRole('textbox', { name: /^Name/ }).fill('Flow test')
      await dialog.getByRole('combobox', { name: /^To/ }).selectOption({ label: 'Regulars (1840)' })
      await dialog.getByRole('textbox', { name: /^Message/ }).fill('Ahoj {{first_name}}, zítra máme otevřeno od 7!')
      await dialog.getByRole('button', { name: 'Create draft' }).click()
      await see(tab, 'Check before sending')
      await see(tab, 'Ready to review.')
      await shoot(tab, `flow-created-${width}.png`, { fullPage: true })

      // A malformed field holds Review back and says which.
      await tab.getByRole('textbox', { name: /^Message/ }).fill('Ahoj {{Křestní jméno}}')
      await press(tab, 'Review…').catch(() => undefined)
      await see(tab, 'These are not fields')
      await shoot(tab, `flow-braces-${width}.png`, { fullPage: true })

      // Review reads the list, shows the card in every language and sends.
      await open(tab, DRAFT)
      await see(tab, 'Ready to review.')
      await press(tab, 'Review…')
      await inDialog(tab, 'Send to 40 people')
      await inDialog(tab, 'Czech (28)')
      await tab.getByRole('dialog').getByRole('button', { name: 'Send to 40 people' }).click()
      await see(tab, 'Sent to 0 of 40')
      await shoot(tab, `flow-sent-${width}.png`, { fullPage: true })

      // The list moved under the dialog: it reads again rather than stopping, then sends.
      await open(tab, DRAFT, 'state=list-moved')
      await see(tab, 'Ready to review.')
      await press(tab, 'Review…')
      await tab.getByRole('dialog').getByRole('button', { name: 'Send to 40 people' }).click()
      await inDialog(tab, 'The list changed since it was first read')
      await shoot(tab, `dialog-review-list-moved-${width}.png`)
      await tab.getByRole('dialog').getByRole('button', { name: 'Send to 40 people' }).click()
      await see(tab, 'Sent to 0 of 40')

      // Another tab reviewed newer wording; the old Send must show it before another press.
      await open(tab, DRAFT, 'state=review-replaced')
      await see(tab, 'Ready to review.')
      await press(tab, 'Review…')
      await tab.getByRole('dialog').getByRole('button', { name: 'Send to 40 people' }).click()
      await inDialog(tab, 'these are the newly reviewed words')
      await shoot(tab, `dialog-review-replaced-${width}.png`)
      await tab.getByRole('dialog').getByRole('button', { name: 'Send to 40 people' }).click()
      await see(tab, 'Sent to 0 of 40')

      // A batch out of credit resumes when a person presses Resume.
      await open(tab, PAUSED)
      await see(tab, 'not enough SMS credit')
      await tab.locator('main').getByRole('button', { exact: true, name: 'Resume' }).click()
      await see(tab, 'Messages go out a few a minute')
      assert.equal(await tab.locator('main').getByRole('button', { exact: true, name: 'Resume' }).count(), 0)
      await shoot(tab, `flow-resumed-${width}.png`, { fullPage: true })

      // A recipient row opens the conversation its message started.
      await open(tab, SENT)
      await see(tab, 'Unconfirmed means')
      await tab.getByRole('searchbox', { name: 'Search recipients' }).fill('jonas')
      await see(tab, 'Jonas Müller')

      // The batch can finish between its own poll and the report's first read.
      await open(tab, SENDING, 'state=recipient-progress')
      await see(tab, 'Sent to 0 of 2')
      await see(tab, '2 sent')
      await tab.getByRole('table', { name: 'Recipients', exact: true }).getByText('Sent', { exact: true })
        .locator('visible=true').first().waitFor()
      assert.equal(await tab.getByRole('table', { name: 'Recipients', exact: true })
        .getByText('Waiting', { exact: true }).count(), 0, 'settled rows follow the live batch counts')
    }
    if (!['0', 'fields', 'choices'].includes(flow)) {
      await walkTemplateAndApproval({ open, press: (name) => press(tab, name), shoot, tab, width })
    }
    if (flow !== '0' && flow !== 'choices') {
      await walkBatchFields({ open, press: (name) => press(tab, name), shoot, tab, width })
    }
    assert.deepEqual(errors, [], `page errors at ${width}px`)
    await context.close()
  }
  console.log(`Outreach suite passed: ${shots} pictures in ${output}`)
} catch (error) {
  console.error(admin.output().slice(-4000))
  throw error
} finally {
  await browser.close()
  await stopProcess(admin)
}
