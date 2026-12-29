import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { verifyCampaignBack } from './detail-back.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { walkEveryBlock } from './builder-blocks.mjs'
import { verifyBuilderRecovery } from './builder-recovery.mjs'
import { walkInContext } from './in-context.mjs'
import { verifyListRecovery } from './list-recovery.mjs'
import { verifyPeopleResults } from '../comms/people-results.mjs'
import { verifySetupRecovery } from './setup-recovery.mjs'
import { verifySocialPages } from './social-pages.mjs'
import { copyFirstCampaign, createWithDesign } from './starting-points.mjs'
import { verifyAlertDelivery, verifyUnavailableSender } from './subscriber-alerts.mjs'

/**
 * Pictures of Clients › Newsletter over a mocked API at 1280 and 390 px —
 * the home in each state, a draft, a scheduled campaign, one going out, a
 * report and its recipients, the builder, the public unsubscribe page, the
 * record page's section and every dialog — then the journeys a person makes:
 * a first send, a schedule taken back, a send that finds the list moved and
 * reads it again, a test before a list is chosen, a picture that left its
 * folder, a resend, a template deleted, the settings changed, recipients
 * searched, and an unsubscribe undone twice —
 * and last the two places the newsletter appears on another section's page,
 * on the routed admin: a person's record and a contact list's door.
 * Each screen must render its headline without a page error; the mocked API
 * throws one for any request the contract would refuse, so a screen that
 * posts the wrong shape fails here.
 */
const output = resolve(process.env.NEWSLETTER_SHOTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/newsletter'))
const FIXTURE = `${ADMIN_URL}/e2e/newsletter/index.html`
const page = (path, query = '') => `path=${encodeURIComponent(path)}${query ? `&${query}` : ''}`

// The seeded campaigns, by the serial `mock-data.ts` gives each.
const campaign = (serial) => `/comms/newsletter/campaigns/30000000-0000-4000-8000-${String(serial).padStart(12, '0')}`
const HOME = '/comms/newsletter'
const DRAFT = campaign(1)
const BLANK = campaign(2)
const SCHEDULED = campaign(3)
const OCTOBER = campaign(10)
const RESEND = campaign(19)
const GOING_OUT = campaign(20)

/** `open` presses a button after the screen loads, so a dialog is pictured without a switch of its own. */
const SCREENS = [
  { headline: 'Confirm your current access to continue.', name: 'permission-required',
    query: page(GOING_OUT, 'state=sending,permission-required') },
  { headline: 'Confirm your current access to continue.', name: 'permission-expired',
    query: page(GOING_OUT, 'state=sending,permission-required,permission-expired') },
  { headline: 'Access cannot be checked right now.', name: 'permission-unavailable',
    query: page(GOING_OUT, 'state=sending,permission-unavailable') },
  { headline: 'The send permission could not be loaded.', name: 'permission-failing',
    query: page(GOING_OUT, 'state=sending,permission-failing') },
  { headline: 'A delivery is still finishing.', name: 'permission-inflight',
    query: page(GOING_OUT, 'state=sending,permission-inflight') },
  { headline: 'Send your first newsletter', name: 'home-first-time', query: page(HOME, 'state=empty') },
  // Rows arrive in the table's own frame, so its heading is what shows; a phone has no help beside it.
  { column: 'Campaign', name: 'home-loading', query: page(HOME, 'state=loading') },
  { headline: 'The campaigns could not be loaded', name: 'home-failed', query: page(HOME, 'state=failing') },
  { headline: 'October hours', name: 'home-campaigns', query: page(HOME) },
  { headline: 'October hours', name: 'home-campaigns-no-help', query: page(HOME, 'help=0') },
  { headline: 'Christmas gift boxes', name: 'home-drafts', query: page(`${HOME}?status=draft`) },
  { headline: 'Sent to 400 of 1,812', name: 'home-sending', query: page(HOME, 'state=sending&help=0') },
  { headline: 'Opened on average', name: 'home-performance', query: page(`${HOME}?tab=performance`) },
  { headline: 'Who follows up', name: 'home-settings', query: page(`${HOME}?tab=settings`) },
  { headline: 'New subscriber alerts', name: 'subscriber-alerts-off', query: page(`${HOME}?tab=settings`) },
  { headline: 'between 1 and 4 a.m.', name: 'subscriber-alerts-email',
    query: page(`${HOME}?tab=settings`, 'state=subscriber-alerts') },
  { headline: 'Your chosen agent is no longer available', name: 'subscriber-agent-unavailable',
    query: page(`${HOME}?tab=settings`, 'state=subscriber-agent-unavailable') },
  { headline: 'Email delivery is waiting for a connected mailbox', name: 'subscriber-email-unavailable',
    query: page(`${HOME}?tab=settings`, 'state=subscriber-email-unavailable') },
  { dialog: 'New campaign', name: 'dialog-new-campaign', open: 'New campaign', query: page(HOME) },
  { dialog: 'New campaign', name: 'dialog-new-campaign-designs', open: 'New campaign', query: page(HOME), tab: 'Designs' },
  { dialog: 'Uploads from the email builder', name: 'dialog-pictures-folder', open: 'Change', query: page(`${HOME}?tab=settings`) },
  { headline: 'Check before sending', name: 'draft-ready', query: page(DRAFT) },
  { headline: 'Still needed', name: 'draft-incomplete', query: page(BLANK) },
  { dialog: 'Start the email', name: 'dialog-start-email', open: 'Write the email', query: page(BLANK) },
  { headline: 'No mailbox is connected yet', name: 'draft-no-mailbox', query: page(BLANK, 'state=no-senders') },
  // A loading screen is a skeleton whose words are its accessible name, never visible text.
  { name: 'campaign-loading', query: page(DRAFT, 'state=loading'), status: 'Loading the campaign' },
  { headline: 'The campaign could not be loaded', name: 'campaign-failed', query: page(DRAFT, 'state=failing') },
  { headline: 'does not exist any more', name: 'campaign-gone', query: page(campaign(999)) },
  { headline: 'Unschedule', name: 'scheduled', query: page(SCHEDULED) },
  { dialog: 'cannot be taken back', name: 'dialog-send', open: 'Send…', query: page(DRAFT) },
  { dialog: 'Reading the list: 700 of 1,840', name: 'dialog-send-reading', open: 'Send…', query: page(DRAFT, 'state=reading') },
  { dialog: 'nobody to send this to', name: 'dialog-send-nobody', open: 'Send…', query: page(DRAFT, 'state=empty-list') },
  { dialog: 'The CRM could not be read', name: 'dialog-send-crm-down', open: 'Send…', query: page(DRAFT, 'state=crm-down') },
  { dialog: 'who are on the list now', name: 'dialog-schedule', open: 'Schedule…', query: page(DRAFT) },
  { headline: 'There is no postal address', name: 'draft-no-address', query: page(DRAFT, 'state=no-address') },
  { dialog: 'Preview', name: 'dialog-preview', open: 'Preview', query: page(DRAFT) },
  { headline: 'Sent to 400 of 1,812', name: 'sending', query: page(GOING_OUT, 'state=sending') },
  { headline: 'asked for a pause', name: 'sending-paused-limit', query: page(GOING_OUT, 'state=paused-limit') },
  { headline: 'could not be reached', name: 'sending-paused-mailbox', query: page(GOING_OUT, 'state=paused-mailbox') },
  { headline: 'Not sent yet', name: 'sending-recipients', query: page(`${GOING_OUT}?tab=recipients`, 'state=sending') },
  { headline: 'The first 24 hours', name: 'report-overview', query: page(OCTOBER) },
  { headline: 'A resend of', name: 'report-resend', query: page(RESEND) },
  { headline: 'Did not open', name: 'report-recipients', query: page(`${OCTOBER}?tab=recipients`) },
  { headline: 'Left every newsletter', name: 'report-recipients-unsubscribed', query: page(`${OCTOBER}?tab=recipients&show=unsubscribed`) },
  { headline: 'Address does not exist', name: 'report-recipients-bounced', query: page(`${OCTOBER}?tab=recipients&show=bounced`) },
  { dialog: 'Nobody who opened it', name: 'dialog-resend', open: 'Resend…', query: page(OCTOBER) },
  { dialog: 'Duplicate', name: 'dialog-duplicate', open: 'Duplicate', query: page(OCTOBER) },
  { dialog: 'Preview', name: 'dialog-view-email', open: 'View email', query: page(OCTOBER) },
  { headline: 'Subject: Gift boxes are back', name: 'builder', query: page(`${DRAFT}/content`, 'designer=1') },
  { headline: 'Subject: Gift boxes are back', name: 'builder-no-designer', query: page(`${DRAFT}/content`, 'designer=0') },
  { headline: 'No subject yet', name: 'builder-empty', query: page(`${BLANK}/content`, 'designer=0') },
  { headline: 'Unsubscribing', name: 'public-unsubscribe', query: page('/newsletter/unsubscribe/tok-jana') },
  { headline: 'Every newsletter from Acme Coffee', name: 'public-unsubscribe-all', query: page('/newsletter/unsubscribe/tok-jana?scope=all') },
  { headline: 'no longer gets', name: 'public-already', query: page('/newsletter/unsubscribe/tok-left') },
  { headline: 'This link is not valid', name: 'public-invalid', query: page('/newsletter/unsubscribe/tok-nobody') },
  { name: 'public-loading', query: page('/newsletter/unsubscribe/tok-jana', 'state=loading'), status: 'One moment' },
  { headline: 'The last newsletters they got', name: 'record-section', query: page('/fixture/record') },
]

// NEWSLETTER_ONLY=name,name reruns a few screens while a picture is being fixed.
const only = process.env.NEWSLETTER_ONLY?.split(',').map((name) => name.trim()).filter(Boolean) ?? []
const screens = only.length > 0 ? SCREENS.filter((screen) => only.includes(screen.name)) : SCREENS
const flow = process.env.NEWSLETTER_FLOW !== '0'
const expectInlineValidation = process.env.FORM_VALIDATION_EXPECT_INLINE !== '0'
// NEWSLETTER_BLOCKS=0 skips adding every one of the 31 blocks to an empty draft and comparing it with Preview.
const everyBlock = process.env.NEWSLETTER_BLOCKS !== '0'
// NEWSLETTER_IN_CONTEXT=0 skips the record page and the list's door, which compile the whole admin.
const inContext = process.env.NEWSLETTER_IN_CONTEXT !== '0'
// NEWSLETTER_WIDTHS=390 reruns one width while its pictures are being fixed.
const widths = (process.env.NEWSLETTER_WIDTHS ?? '1280,390').split(',').map(Number)
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
let shots = 0
/**
 * An email is shown in a frame of its own, which takes its height once its fonts and pictures are in;
 * a picture taken before that shows an empty card.
 */
const settle = async (tab) => {
  await tab.waitForFunction(() => [...document.querySelectorAll('iframe[srcdoc]')]
    .every((frame) => frame.contentDocument?.readyState === 'complete' && frame.offsetHeight > 1), null, { timeout: 60_000 })
  await tab.waitForTimeout(500)
}
const shoot = async (tab, name, { settled = true, ...options } = {}) => {
  // A screen that is still loading has nothing to settle: a frame kept from an earlier visit never fills in.
  if (settled) await settle(tab)
  else await tab.waitForTimeout(500)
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
/** A table folds a value into its first cell below 48rem and hides it above, so only a visible match counts. */
const see = (tab, text, timeout = 60_000) =>
  tab.locator('main').getByText(text, { exact: false }).locator('visible=true').first().waitFor({ timeout })
const seeStatus = (tab, name, timeout = 60_000) => tab.getByRole('status', { name }).first().waitFor({ timeout })
const seeColumn = (tab, name) =>
  tab.getByRole('columnheader', { exact: true, name }).first().waitFor({ timeout: 120_000 })
const inDialog = (tab, text) => tab.getByRole('dialog').getByText(text, { exact: false }).first().waitFor({ timeout: 60_000 })
// A cold Vite bundles the builder's own dependencies the first time it is opened, which can take minutes once.
const open = (tab, path, query = '') => tab.goto(`${FIXTURE}?${page(path, query)}`, { timeout: 300_000 })

try {
  await mkdir(output, { recursive: true })
  for (const width of widths) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB',
      timezoneId: 'Europe/London', viewport: { height: 900, width } })
    const tab = await context.newPage()
    const errors = []
    tab.on('pageerror', (error) => { errors.push(String(error)); console.error(`page error at ${width}px: ${String(error)}`) })
    for (const screen of screens) {
      // A cold Vite pre-bundles on the first request, which can take a while once.
      await tab.goto(`${FIXTURE}?${screen.query}`, { timeout: 300_000 })
      if (screen.open) {
        await tab.locator('main').getByRole('heading', { level: 1 }).first().waitFor({ timeout: 120_000 })
        // The button is there once what it acts on has loaded.
        await tab.locator('main').getByRole('button').filter({ hasText: /\S/ }).first().waitFor({ timeout: 120_000 })
        await tab.waitForTimeout(600)
        await press(tab, screen.open)
        await inDialog(tab, screen.dialog)
        if (screen.tab) await tab.getByRole('dialog').getByRole('tab', { exact: true, name: screen.tab }).click()
      } else {
        try {
          if (screen.status) await seeStatus(tab, screen.status, 120_000)
          else if (screen.column) await seeColumn(tab, screen.column)
          else await see(tab, screen.headline, screen.name.startsWith('subscriber-') ? 30_000 : 120_000)
        } catch (error) {
          await shoot(tab, `${screen.name}-failed-${width}.png`, { fullPage: true })
          throw error
        }
      }
      await shoot(tab, `${screen.name}-${width}.png`, {
        fullPage: !screen.open && !screen.name.startsWith('builder'), settled: !screen.status,
      })
      if (screen.name === 'home-settings') await verifySocialPages(tab)
      if (screen.name === 'dialog-new-campaign') {
        const dialog = tab.getByRole('dialog', { name: 'New campaign', exact: true })
        const create = dialog.getByRole('button', { name: 'Create campaign', exact: true })
        assert.equal(await create.isDisabled(), !expectInlineValidation)
        if (expectInlineValidation) {
          await create.click()
          assert.equal(await dialog.getByRole('textbox', { name: /^Name/ }).getAttribute('aria-invalid'), 'true')
          await dialog.getByRole('alert').getByText('Required', { exact: true }).waitFor()
        }
        await shoot(tab, `dialog-new-campaign-empty-submit-${width}.png`)
      }
      if (screen.name === 'dialog-duplicate') {
        const dialog = tab.getByRole('dialog', { name: 'Duplicate', exact: true })
        await dialog.getByRole('textbox', { name: /^Name/ }).fill('')
        const duplicate = dialog.getByRole('button', { name: 'Create draft', exact: true })
        assert.equal(await duplicate.isDisabled(), !expectInlineValidation)
        if (expectInlineValidation) {
          await duplicate.click()
          assert.equal(await dialog.getByRole('textbox', { name: /^Name/ }).getAttribute('aria-invalid'), 'true')
          await dialog.getByRole('alert').getByText('Required', { exact: true }).waitFor()
        }
        await shoot(tab, `dialog-duplicate-empty-submit-${width}.png`)
      }
      if (screen.name === 'builder-empty') {
        await press(tab, 'Save as template…')
        const dialog = tab.getByRole('dialog', { name: 'Save as template', exact: true })
        await dialog.waitFor()
        const save = dialog.getByRole('button', { name: 'Save template', exact: true })
        assert.equal(await save.isDisabled(), !expectInlineValidation)
        if (expectInlineValidation) {
          await save.click()
          assert.equal(await dialog.getByRole('textbox', { name: /^Template name/ }).getAttribute('aria-invalid'), 'true')
          await dialog.getByRole('alert').getByText('Required', { exact: true }).waitFor()
        }
        await shoot(tab, `dialog-save-template-empty-submit-${width}.png`)
      }
      if (screen.name === 'subscriber-agent-unavailable') {
        await verifyUnavailableSender({ tab, reopen: () => tab.goto(`${FIXTURE}?${screen.query}`) })
      }
    }

    if (screens.some(screen => screen.name === 'report-recipients')) {
      await verifyPeopleResults({ tab, width, open: () => open(tab, `${OCTOBER}?tab=recipients`, 'state=late-people') })
    }

    if (screens.some(screen => screen.name === 'draft-ready')) {
      await verifySetupRecovery({ tab, open: (state) => open(tab, DRAFT, `state=${state}`) })
    }

    if (screens.some(screen => screen.name === 'permission-required')) {
      await open(tab, GOING_OUT, 'state=sending,permission-required')
      await see(tab, 'Confirm your current access to continue.')
      await tab.getByRole('button', { name: 'Resume', exact: true }).click()
      await inDialog(tab, 'Confirm your access to the remaining')
      await inDialog(tab, 'Emails already sent or with an unknown delivery result will not be sent again.')
      await shoot(tab, `permission-confirm-${width}.png`)
      await tab.getByRole('dialog').getByRole('button', { name: 'Confirm and resume', exact: true }).click()
      await tab.getByRole('dialog').waitFor({ state: 'detached', timeout: 60_000 })
      await tab.getByText('Confirm your current access to continue.', { exact: false })
        .waitFor({ state: 'detached', timeout: 60_000 })
      assert.equal(await tab.getByRole('button', { name: 'Resume', exact: true }).count(), 0)
      await shoot(tab, `permission-resumed-${width}.png`, { fullPage: true })
    }

    if (screens.some(screen => screen.name === 'permission-expired')) {
      await open(tab, GOING_OUT, 'state=sending,permission-required,permission-expired')
      await see(tab, 'Confirm your current access to continue.')
      await tab.getByRole('button', { name: 'Resume', exact: true }).click()
      await inDialog(tab, 'Confirm your access to the remaining')
      await tab.getByRole('dialog').getByRole('button', { name: 'Confirm and resume', exact: true }).click()
      await inDialog(tab, 'The permission review expired. Confirm again to restart the checks.')
      await shoot(tab, `permission-review-expired-${width}.png`)
      await tab.getByRole('dialog').getByRole('button', { name: 'Confirm and resume', exact: true }).click()
      await tab.getByRole('dialog').waitFor({ state: 'detached', timeout: 60_000 })
      await tab.getByText('Confirm your current access to continue.', { exact: false })
        .waitFor({ state: 'detached', timeout: 60_000 })
    }

    if (screens.some((screen) => screen.name === 'subscriber-alerts-off')) {
      if (screens.at(-1)?.name !== 'subscriber-alerts-off') await open(tab, `${HOME}?tab=settings`)
      await verifyAlertDelivery({ tab, width, see, shoot })
    }

    if (everyBlock) {
      await open(tab, `${BLANK}/content`, 'designer=0')
      await see(tab, 'No subject yet')
      await walkEveryBlock({ pathFor: (name) => resolve(output, name), press, see, tab, width })
      shots += 2
    }

    if (flow) {
      if (width >= 768) await verifyCampaignBack(tab, open, see, DRAFT, OCTOBER)
      await verifyListRecovery(tab, open, 'campaign')
      for (const conflict of [false, true]) {
        await open(tab, `${BLANK}/content`, 'designer=0&state=saving-content' + (conflict ? ',conflict' : ''))
        await verifyBuilderRecovery({ tab, width, press, see, conflict })
      }
      await open(tab, `${HOME}?new=1`, 'state=late-campaigns')
      await copyFirstCampaign(tab)

      // A first send: new campaign from a design of the store, a subject, the sender, a block added in the
      // builder, then Send through the audience step to the campaign going out.
      await open(tab, HOME, 'state=saving-design')
      await see(tab, 'October hours')
      await press(tab, 'New campaign')
      const dialog = tab.getByRole('dialog')
      await dialog.getByRole('textbox', { name: 'Name' }).fill('Flow test')
      // The store is a step of this dialog: a card opens a design, and using it comes back to the dialog with it.
      await dialog.getByRole('tab', { exact: true, name: 'Designs' }).click()
      await dialog.getByRole('button', { name: /^Browse \d+ designs$/ }).click()
      await dialog.locator('ul > li > button').first().click({ timeout: 120_000 })
      await dialog.getByRole('button', { exact: true, name: 'Use this design' }).click()
      await dialog.getByRole('button', { exact: true, name: 'Choose another design' }).waitFor({ timeout: 30_000 })
      assert.equal(await dialog.getByRole('textbox', { name: 'Name' }).inputValue(), 'Flow test')
      await createWithDesign(tab)
      await see(tab, 'Check before sending')
      await tab.getByRole('textbox', { name: 'Subject line' }).fill('Flow test subject')
      await tab.getByRole('combobox', { name: 'Address' }).selectOption({ label: 'Events ‹events@acmecoffee.cz›' })
      // A required field's name carries its mark.
      await tab.getByRole('textbox', { name: /^Name/ }).fill('Acme Coffee events')
      await tab.getByRole('textbox', { name: /^Name/ }).blur()
      await see(tab, 'Ready to go to Newsletter (1,840 people).')
      await tab.getByRole('button', { name: 'Edit the email' }).click()
      await see(tab, 'Subject: Flow test subject')
      // A block is pressed as well as dragged; the builder draws each one twice, once as what is dragged.
      if (width < 1024) await tab.getByRole('button', { exact: true, name: 'Add block' }).click()
      await tab.getByTestId('drawer-item:Divider').getByRole('button', { name: /^Divider/ }).click()
      await see(tab, 'Saved')
      await press(tab, 'Done')
      await see(tab, 'Check before sending')
      await press(tab, 'Send…')
      await inDialog(tab, 'cannot be taken back')
      await tab.getByRole('dialog').getByRole('button', { name: 'Send to 1,810 people' }).click()
      await see(tab, 'Sent to 400 of 1,810')
      await shoot(tab, `flow-sent-${width}.png`)

      // A layout is a start too: three columns on bands, drawn in the builder as they will be sent.
      await open(tab, HOME)
      await see(tab, 'October hours')
      await press(tab, 'New campaign')
      await tab.getByRole('dialog').getByRole('textbox', { name: 'Name' }).fill('Layout test')
      // A card choice is its radio, drawn over the whole card.
      await tab.getByRole('dialog').getByRole('radio', { name: /^1:3 columns, banded/ }).check()
      await tab.getByRole('dialog').getByRole('button', { name: 'Create campaign' }).click()
      await see(tab, 'Check before sending')
      await tab.getByRole('button', { name: 'Edit the email' }).click()
      await see(tab, 'No subject yet')
      await shoot(tab, `flow-layout-builder-${width}.png`)
      await press(tab, 'Done')
      await see(tab, 'Check before sending')

      // A draft with no email yet asks what to start from before the builder opens.
      await open(tab, BLANK)
      await see(tab, 'Still needed')
      await press(tab, 'Write the email')
      await inDialog(tab, 'Start the email')
      await tab.getByRole('dialog').getByRole('radio', { name: /^Picture beside text/ }).check()
      await tab.getByRole('dialog').getByRole('button', { name: 'Open the builder' }).click()
      await see(tab, 'No subject yet')
      await tab.locator('iframe#preview-frame').contentFrame().getByText('A smaller heading').first().waitFor({ timeout: 60_000 })
      await shoot(tab, `flow-started-email-${width}.png`)

      // Scheduled, then taken back: the rows lock, and Unschedule returns the draft with Send on it.
      await open(tab, DRAFT)
      await see(tab, 'Check before sending')
      await press(tab, 'Schedule…')
      await inDialog(tab, 'who are on the list now')
      await tab.getByRole('dialog').getByRole('button', { exact: true, name: 'Schedule' }).click()
      await see(tab, 'who were on Newsletter when it was scheduled')
      await shoot(tab, `flow-scheduled-${width}.png`)
      assert.equal(await tab.getByRole('textbox', { name: 'Subject line' }).isDisabled(), true, 'a scheduled campaign is locked')
      await tab.locator('main').getByRole('button', { name: 'Unschedule' }).first().click()
      await tab.locator('main').getByRole('button', { exact: true, name: 'Send…' }).waitFor({ timeout: 60_000 })
      assert.equal(await tab.getByRole('textbox', { name: 'Subject line' }).isDisabled(), false, 'a draft again')

      // The list moved after it was read: the send goes back to reading it rather than stopping, then goes.
      await open(tab, DRAFT, 'state=list-moved')
      await see(tab, 'Check before sending')
      await press(tab, 'Send…')
      await inDialog(tab, 'cannot be taken back')
      await tab.getByRole('dialog').getByRole('button', { name: 'Send to 1,810 people' }).click()
      await inDialog(tab, 'The list changed since it was first read')
      await tab.getByRole('dialog').getByRole('button', { name: 'Send to 1,810 people' }).waitFor({ timeout: 60_000 })
      await shoot(tab, `dialog-send-list-moved-${width}.png`)
      await tab.getByRole('dialog').getByRole('button', { name: 'Send to 1,810 people' }).click()
      await see(tab, 'Sent to 400 of 1,810')

      // A test goes to the person asking, so it needs no list; a picture that left the folder stops it, and the send.
      await open(tab, DRAFT)
      await see(tab, 'Check before sending')
      await tab.getByRole('combobox', { name: 'Recipients' }).selectOption({ label: 'Choose a list' })
      await see(tab, 'Still needed: a list.')
      await tab.getByRole('button', { name: 'Send a test to my inbox' }).click()
      await see(tab, 'A test went to ondrej@acmecoffee.cz')
      await shoot(tab, `flow-test-without-list-${width}.png`)
      await open(tab, DRAFT, 'state=picture-gone')
      await see(tab, 'Check before sending')
      await tab.getByRole('button', { name: 'Send a test to my inbox' }).click()
      await see(tab, 'A picture in the email is no longer in the pictures folder')
      await press(tab, 'Send…')
      await inDialog(tab, 'cannot be taken back')
      await tab.getByRole('dialog').getByRole('button', { name: 'Send to 1,810 people' }).click()
      await inDialog(tab, 'A picture in the email is no longer in the pictures folder')
      await shoot(tab, `dialog-send-picture-gone-${width}.png`)

      // A resend to the people the October letter missed: the choice, then its own audience, then the send.
      await open(tab, OCTOBER)
      await see(tab, 'The first 24 hours')
      // A chart's numbers, which only a hover showed, are a table a screen reader and a page tool read.
      const firstDay = tab.getByRole('table', { name: 'The first 24 hours' })
      assert.equal(await firstDay.getByRole('row').count(), 25)
      await firstDay.getByRole('rowheader', { exact: true, name: '1 hour after sending' }).waitFor({ state: 'attached' })
      await open(tab, `${HOME}?tab=performance`)
      await see(tab, 'Opened on average')
      await see(tab, 'Open rate is the percentage of delivered emails that recipients opened.')
      await see(tab, 'on average per campaign')
      const ranked = tab.getByRole('table', { name: 'Campaigns by open rate' })
      // The small alumni list outranks Cold brew cans despite far fewer opens.
      assert.match(await ranked.getByRole('row').nth(1).innerText(), /Alumni: advanced latte art/)
      const trend = tab.getByRole('table', { name: 'Over time' })
      assert.ok(await trend.getByRole('row').count() > 1)
      assert.equal(await trend.getByRole('columnheader').allTextContents().then((names) => names.join('|')),
        'Campaign|Opened|Clicked')
      await open(tab, OCTOBER)
      await see(tab, 'The first 24 hours')
      await press(tab, 'Resend…')
      await tab.getByRole('dialog').getByRole('checkbox', { name: /did not open/ }).check()
      await tab.getByRole('dialog').getByRole('button', { name: 'Continue' }).click()
      await inDialog(tab, 'saved as a draft')
      await shoot(tab, `dialog-resend-audience-${width}.png`)
      await tab.getByRole('dialog').getByRole('button', { name: /^Resend to / }).click()
      await see(tab, 'A resend of')
      await see(tab, 'Sent to 400 of')
      await shoot(tab, `flow-resent-${width}.png`)

      // A saved template is deleted from New campaign, after it asks.
      await open(tab, HOME)
      await see(tab, 'October hours')
      await press(tab, 'New campaign')
      await tab.getByRole('dialog').getByRole('tab', { name: /^Your templates/ }).click()
      await tab.getByRole('dialog').getByRole('button', { name: 'Delete template “Monthly news”' }).click()
      await tab.getByText('Delete “Monthly news”?').waitFor({ timeout: 60_000 })
      await shoot(tab, `dialog-delete-template-${width}.png`)
      await tab.getByTestId('confirm-dialog-confirm').click()
      await tab.getByText('Your templates').waitFor({ state: 'detached', timeout: 60_000 })

      // Settings save as they change: another agent by default, and the postal address when the field is left.
      await open(tab, `${HOME}?tab=settings`)
      await see(tab, 'Who follows up')
      await tab.getByRole('combobox', { name: 'For every newsletter' }).selectOption({ label: 'Mia — Shared' })
      await tab.getByRole('combobox', { name: 'Agent for Newsletter' }).locator('option', { hasText: 'Same as every newsletter (Mia)' })
        .waitFor({ state: 'attached', timeout: 60_000 })
      await tab.getByRole('textbox', { name: 'Postal address' }).fill('Acme Coffee s.r.o.\nKarlova 12, 110 00 Praha 1')
      await tab.getByRole('textbox', { name: 'Postal address' }).blur()
      await see(tab, 'Saved.')

      // Recipients: more on demand, a search the server answers, and a row that opens the person's record.
      await open(tab, `${OCTOBER}?tab=recipients`)
      await see(tab, 'Showing 50 of 1,812')
      await tab.locator('main').getByRole('button', { name: 'Show more' }).click()
      await see(tab, 'Showing 100 of 1,812')
      await tab.getByRole('searchbox', { name: 'Search recipients' }).fill('jana.novakova@')
      await see(tab, '1 person')
      await tab.getByRole('button', { name: 'Open Jana Nováková' }).click()

      // The record's newsletter section: an unsubscribe is undone after it asks, and the line goes.
      await see(tab, 'The last newsletters they got')
      await tab.locator('main').getByRole('button', { name: 'Subscribe again' }).click()
      await tab.getByText('Subscribe jana.novakova@example.cz again?').waitFor({ timeout: 60_000 })
      await shoot(tab, `dialog-record-subscribe-${width}.png`)
      await tab.getByTestId('confirm-dialog-confirm').click()
      await tab.locator('main').getByText('unsubscribed from Workshop alumni').waitFor({ state: 'detached', timeout: 60_000 })

      // The public page: unsubscribe with a reason, then back again.
      await open(tab, '/newsletter/unsubscribe/tok-jana')
      await see(tab, 'Unsubscribing jana.novakova@example.cz')
      await tab.getByText('Too many emails', { exact: true }).click()
      await tab.getByRole('button', { exact: true, name: 'Unsubscribe' }).click()
      await see(tab, 'Done. You will not get this mailing list from Acme Coffee any more.')
      await shoot(tab, `flow-unsubscribed-${width}.png`)
      await tab.getByRole('button', { name: 'Subscribe again' }).click()
      await see(tab, 'Welcome back')
      await shoot(tab, `flow-resubscribed-${width}.png`)
    }
    assert.deepEqual(errors, [], `page errors at ${width}px`)
    await context.close()
    if (inContext) await walkInContext(browser, width, shoot)
  }
  console.log(`Newsletter suite passed: ${shots} pictures in ${output}`)
} catch (error) {
  // What was on screen when a step failed, for whoever reads the failure.
  for (const context of browser.contexts()) {
    for (const open of context.pages()) {
      const width = open.viewportSize()?.width ?? 0
      await open.screenshot({ path: resolve(output, `newsletter-failure-${width}.png`) }).catch(() => undefined)
    }
  }
  throw error
} finally {
  await browser.close()
  await stopProcess(admin)
}
