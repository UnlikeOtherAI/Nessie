import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Pictures of Clients › Newsletter over mock data at 1280 and 390 px — the
 * home in each state, a draft, a scheduled campaign, a report and its
 * recipients, the builder, the public unsubscribe page and every dialog —
 * then two runs through: a campaign written and sent, and a resend. A
 * design-approval suite: it asserts that each screen rendered without a
 * page error and that its headline is on screen.
 */
const output = resolve(process.env.NEWSLETTER_SHOTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/newsletter'))
const FIXTURE = `${ADMIN_URL}/e2e/newsletter/index.html`
const page = (path, query = '') => `path=${encodeURIComponent(path)}${query ? `&${query}` : ''}`

/** `open` presses a header button after the screen loads, so a dialog is pictured without a switch of its own. */
const SCREENS = [
  { headline: 'Send your first newsletter', name: 'home-first-time', query: `${page('/comms/newsletter')}&state=empty` },
  { headline: 'October hours', name: 'home-campaigns', query: page('/comms/newsletter') },
  { headline: 'October hours', name: 'home-campaigns-no-help', query: `${page('/comms/newsletter')}&help=0` },
  { headline: 'Christmas gift boxes', name: 'home-drafts', query: page('/comms/newsletter?status=draft') },
  { headline: 'Opened on average', name: 'home-performance', query: page('/comms/newsletter?tab=performance') },
  { headline: 'Who follows up', name: 'home-settings', query: page('/comms/newsletter?tab=settings') },
  { dialog: 'New campaign', name: 'dialog-new-campaign', open: 'New campaign', query: page('/comms/newsletter') },
  { headline: 'Check before sending', name: 'draft-ready', query: page('/comms/newsletter/campaigns/c-draft-1') },
  { headline: 'Still needed', name: 'draft-incomplete', query: page('/comms/newsletter/campaigns/c-draft-2') },
  { headline: 'Unschedule', name: 'scheduled', query: page('/comms/newsletter/campaigns/c-sched-1') },
  { dialog: 'Send now?', name: 'dialog-send', open: /^Send to /, query: page('/comms/newsletter/campaigns/c-draft-1') },
  { dialog: 'Schedule', name: 'dialog-schedule', open: 'Schedule…', query: page('/comms/newsletter/campaigns/c-draft-1') },
  { dialog: 'Preview', name: 'dialog-preview', open: 'Preview', query: page('/comms/newsletter/campaigns/c-draft-1') },
  { headline: 'The first 24 hours', name: 'report-overview', query: page('/comms/newsletter/campaigns/c-10') },
  { headline: 'A resend of', name: 'report-resend', query: page('/comms/newsletter/campaigns/c-09b') },
  { headline: 'Did not open', name: 'report-recipients', query: page('/comms/newsletter/campaigns/c-10?tab=recipients') },
  { headline: 'Stopped all mail', name: 'report-recipients-unsubscribed', query: page('/comms/newsletter/campaigns/c-10?tab=recipients&show=unsubscribed') },
  { dialog: 'Resend', name: 'dialog-resend', open: 'Resend…', query: page('/comms/newsletter/campaigns/c-10') },
  { dialog: 'Duplicate', name: 'dialog-duplicate', open: 'Duplicate', query: page('/comms/newsletter/campaigns/c-10') },
  { headline: 'Gift boxes are back', name: 'builder', query: `${page('/comms/newsletter/campaigns/c-draft-1/content')}&designer=1` },
  { headline: 'Gift boxes are back', name: 'builder-no-designer', query: `${page('/comms/newsletter/campaigns/c-draft-1/content')}&designer=0` },
  { headline: 'joined the newsletter', name: 'builder-empty', query: `${page('/comms/newsletter/campaigns/c-draft-2/content')}&designer=0` },
  { headline: 'Unsubscribing', name: 'public-unsubscribe', query: page('/newsletter/unsubscribe/t1') },
  { headline: 'no longer gets', name: 'public-already', query: page('/newsletter/unsubscribe/already') },
  { headline: 'has expired', name: 'public-expired', query: page('/newsletter/unsubscribe/expired') },
]

// NEWSLETTER_ONLY=name,name reruns a few screens while a picture is being fixed.
const only = process.env.NEWSLETTER_ONLY?.split(',').map((name) => name.trim()).filter(Boolean) ?? []
const screens = only.length > 0 ? SCREENS.filter((screen) => only.includes(screen.name)) : SCREENS
const flow = process.env.NEWSLETTER_FLOW !== '0'
// NEWSLETTER_WIDTHS=390 reruns one width while its pictures are being fixed.
const widths = (process.env.NEWSLETTER_WIDTHS ?? '1280,390').split(',').map(Number)
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const shoot = (target, name, options = {}) => target.screenshot({ animations: 'disabled', path: resolve(output, name), ...options })
try {
  await mkdir(output, { recursive: true })
  for (const width of widths) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
    const tab = await context.newPage()
    const errors = []
    tab.on('pageerror', (error) => { errors.push(String(error)); console.error(`page error at ${width}px: ${String(error)}`) })
    for (const screen of screens) {
      // A cold Vite pre-bundles on the first request, which can take a while once.
      await tab.goto(`${FIXTURE}?${screen.query}`, { timeout: 300_000 })
      if (screen.open) {
        await tab.locator('main').getByRole('heading', { level: 1 }).first().waitFor({ timeout: 120_000 })
        const button = tab.locator('main').getByRole('button', { name: screen.open }).first()
        if (await button.count() === 0) {
          // A narrow header folds its actions into More.
          await tab.locator('main').getByRole('button', { name: 'More' }).first().click()
          await tab.getByRole('menuitem', { name: screen.open }).click()
        } else {
          await button.click()
        }
        await tab.getByRole('dialog').getByText(screen.dialog, { exact: false }).first().waitFor({ timeout: 60_000 })
      } else {
        // A table folds a value into its first cell below 48rem and hides it above, so only a visible match counts.
        await tab.locator('main').getByText(screen.headline, { exact: false }).locator('visible=true').first()
          .waitFor({ timeout: 120_000 })
      }
      await tab.waitForTimeout(400)
      await shoot(tab, `${screen.name}-${width}.png`, { fullPage: !screen.open && !screen.name.startsWith('builder') })
    }

    if (flow) {
      // One campaign from nothing to sent: new, named, a list, a subject, a heading block, Send.
      await tab.goto(`${FIXTURE}?${page('/comms/newsletter')}`, { timeout: 120_000 })
      await tab.locator('main').getByRole('button', { name: 'New campaign' }).first().click()
      const dialog = tab.getByRole('dialog')
      await dialog.getByRole('textbox', { name: 'Name' }).fill('Flow test')
      // The template cards are labels over hidden radios, so the card is what a person presses.
      await dialog.getByText('Announcement', { exact: true }).click()
      await dialog.getByRole('button', { name: 'Create campaign' }).click()
      await tab.locator('main').getByText('Check before sending').waitFor({ timeout: 60_000 })
      await tab.getByRole('textbox', { name: 'Subject line' }).fill('Flow test subject')
      await tab.getByRole('button', { name: 'Edit the email' }).click()
      await tab.locator('main').getByText('Something new').first().waitFor({ timeout: 60_000 })
      if (width >= 1024) {
        // The palette's buttons share their names with the canvas's blocks; the panel scopes the press.
        const panel = tab.getByRole('complementary', { name: 'Blocks and settings' })
        await panel.getByRole('button', { name: 'Space', exact: true }).click()
        await tab.getByRole('button', { name: /Remove Space/ }).first().waitFor()
      }
      await tab.getByRole('button', { name: 'Done', exact: true }).click()
      await tab.locator('main').getByText('Check before sending').waitFor({ timeout: 60_000 })
      await tab.getByRole('button', { name: /^Send to / }).click()
      await tab.getByRole('dialog').getByRole('button', { name: /^Send to / }).click()
      await tab.locator('main').getByText('Sent a few minutes ago').waitFor({ timeout: 60_000 })
      await shoot(tab, `flow-sent-${width}.png`)

      // A resend to the people who did not open the October letter.
      await tab.goto(`${FIXTURE}?${page('/comms/newsletter/campaigns/c-10')}`, { timeout: 120_000 })
      await tab.locator('main').getByRole('button', { name: 'Resend…' }).first().click()
      await tab.getByRole('dialog').getByRole('checkbox', { name: /did not open/ }).check()
      await tab.getByRole('dialog').getByRole('button', { name: /^Resend to / }).click()
      await tab.locator('main').getByText('A resend of').waitFor({ timeout: 60_000 })
      await shoot(tab, `flow-resent-${width}.png`)
    }
    assert.deepEqual(errors, [], `page errors at ${width}px`)
    await context.close()
  }
  console.log(`Newsletter pictures: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
