import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { verifyFormBack } from './detail-back.mjs'
import { verifyHostedOutcome } from './hosted-outcomes.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { verifyListRecovery } from './list-recovery.mjs'
import { verifyMessageConfirmation, verifyPeopleResults } from '../comms/people-results.mjs'

/**
 * Pictures of Clients › Contacts › Contact forms over the newsletter
 * fixture's mocked API at 1280 and 390 px: the list in each state, a form's
 * three tabs, the message dialog, the hosted page and its landings, every
 * dialog, and the Channels page with a contact form among the websites.
 * Then the journeys a person makes: a first form made with its own list, a
 * dropdown added with its options and the preview following it, the embed
 * code copied, and a message opened and marked read. Each screen must render
 * its headline without a page error; the mocked API throws one for any
 * request the contract would refuse.
 */
const output = resolve(process.env.CONTACT_SHOTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/contact-forms'))
const FIXTURE = `${ADMIN_URL}/e2e/newsletter/index.html`
const page = (path, query = '') => `path=${encodeURIComponent(path)}${query ? `&${query}` : ''}`

const FORMS = '/comms/contact-forms'
const form = (serial) => `/comms/contact-forms/c0000000-0000-4000-8000-${String(serial).padStart(12, '0')}`
const WEBSITE = form(1)
const WHOLESALE = form(2)
const HOSTED = '/contact/c0000000-0000-4000-8000-000000000001'

const SCREENS = [
  { headline: 'Let people write to you from your website', name: 'forms-first-time', query: page(FORMS, 'state=empty') },
  { headline: 'Website contact', name: 'forms-list', query: page(FORMS) },
  { headline: 'The contact forms could not be loaded', name: 'forms-failed', query: page(FORMS, 'state=failing') },
  { dialog: 'New contact form', name: 'dialog-new-form', open: 'New contact form', query: page(FORMS) },
  { headline: 'Where messages go', name: 'form-setup', query: page(WEBSITE) },
  { headline: 'Where messages go', name: 'form-setup-wholesale', query: page(WHOLESALE) },
  { headline: 'Embed code', name: 'form-embed', query: page(`${WEBSITE}?tab=embed`) },
  { headline: 'Unread', name: 'form-messages', query: page(`${WEBSITE}?tab=messages`) },
  { headline: 'Asked for marketing', name: 'form-messages-marketing', query: page(`${WEBSITE}?tab=messages&show=marketing`) },
  { headline: 'Nobody has written in yet', name: 'form-messages-nobody', query: page(`${WHOLESALE}?tab=messages`) },
  { loading: 'Loading the form', name: 'form-loading', query: page(WEBSITE, 'state=loading') },
  { headline: 'does not exist any more', name: 'form-gone', query: page(form(999)) },
  { dialog: 'Delete Website contact?', name: 'dialog-delete-form', open: 'Delete', query: page(WEBSITE) },
  { headline: 'Write to Acme Coffee', name: 'public-form', query: page(HOSTED) },
  { headline: 'Message sent', name: 'public-sent', query: page(`${HOSTED}/sent?email=jana%40example.cz`) },
  { headline: 'Confirmed', name: 'public-confirmed', query: page(`${HOSTED}/confirmed?email=jana%40example.cz`) },
  { headline: 'Link no longer valid', name: 'public-invalid', query: page(`${HOSTED}/invalid`) },
  { headline: 'acmecoffee.co.uk', name: 'channels-websites', query: page('/fixture/channels') },
]

const only = process.env.CONTACT_ONLY?.split(',').map((name) => name.trim()).filter(Boolean) ?? []
const screens = only.length > 0 ? SCREENS.filter((screen) => only.includes(screen.name)) : SCREENS
const flow = process.env.CONTACT_FLOW !== '0'
const expectInlineValidation = process.env.FORM_VALIDATION_EXPECT_INLINE !== '0'
const widths = (process.env.CONTACT_WIDTHS ?? '1280,390').split(',').map(Number)
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
let shots = 0
/** The preview is a frame of its own that takes its height once laid out; a picture taken earlier is an empty card. */
const settle = async (tab) => {
  await tab.waitForFunction(() => [...document.querySelectorAll('iframe[srcdoc]')]
    .every((frame) => frame.contentDocument?.readyState === 'complete' && frame.offsetHeight > 1), null, { timeout: 60_000 })
  await tab.waitForTimeout(500)
}
const shoot = async (tab, name, options = {}) => {
  await settle(tab)
  await tab.screenshot({ animations: 'disabled', path: resolve(output, name), ...options })
  shots += 1
}
const press = async (tab, name) => {
  const button = tab.locator('main').getByRole('button', { exact: true, name }).first()
  if (await button.count() > 0) return button.click()
  await tab.locator('main').getByRole('button', { name: 'More' }).first().click()
  return tab.getByRole('menuitem', { exact: true, name }).click()
}
const see = (tab, text, timeout = 60_000) =>
  tab.locator('main').getByText(text, { exact: false }).locator('visible=true').first().waitFor({ timeout })
const inDialog = (tab, text) =>
  tab.getByRole('dialog').getByText(text, { exact: false }).first().waitFor({ timeout: 60_000 })
const open = (tab, path, query = '') => tab.goto(`${FIXTURE}?${page(path, query)}`, { timeout: 120_000 })

try {
  await mkdir(output, { recursive: true })
  for (const width of widths) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const tab = await context.newPage()
    const errors = []
    tab.on('pageerror', (error) => { errors.push(String(error)); console.error(`page error at ${width}px: ${String(error)}`) })
    for (const screen of screens) {
      await tab.goto(`${FIXTURE}?${screen.query}`, { timeout: 300_000 })
      if (screen.open) {
        await tab.locator('main').getByRole('heading', { level: 1 }).first().waitFor({ timeout: 120_000 })
        await tab.locator('main').getByRole('button').filter({ hasText: /\S/ }).first().waitFor({ timeout: 120_000 })
        await tab.waitForTimeout(600)
        await press(tab, screen.open)
        await inDialog(tab, screen.dialog)
      } else if (screen.loading) {
        // A skeleton names itself to assistive technology only.
        await tab.locator('main').getByRole('status', { name: screen.loading }).first().waitFor({ timeout: 120_000 })
      } else {
        await see(tab, screen.headline, 120_000)
      }
      await shoot(tab, `${screen.name}-${width}.png`, { fullPage: !screen.open })
      await verifyHostedOutcome(tab, screen.name, HOSTED, 'Write to Acme Coffee')
      if (screen.name === 'dialog-new-form') {
        const dialog = tab.getByRole('dialog', { name: 'New contact form', exact: true })
        const create = dialog.getByRole('button', { name: 'Create form', exact: true })
        assert.equal(await create.isDisabled(), !expectInlineValidation)
        if (expectInlineValidation) {
          await create.click()
          assert.equal(await dialog.getByRole('textbox', { name: /^Name/ }).getAttribute('aria-invalid'), 'true')
          await dialog.getByRole('alert').getByText('Required', { exact: true }).waitFor()
        }
        await shoot(tab, `dialog-new-form-empty-submit-${width}.png`)
      }
    }

    if (screens.some(screen => screen.name === 'form-messages')) {
      const path = `${WEBSITE}?tab=messages`
      await open(tab, path)
      await verifyMessageConfirmation(tab)
      await verifyPeopleResults({ tab, width, list: 'messages', open: () => open(tab, path, 'state=late-people') })
    }
    if (flow) {
      await verifyListRecovery(tab, open, 'contact')
      // A first form, into a list of its own named after it; it opens on its own page with the preview drawn.
      await open(tab, FORMS, 'state=empty')
      await see(tab, 'Let people write to you from your website')
      await tab.locator('main').getByRole('button', { name: 'New contact form' }).first().click()
      const dialog = tab.getByRole('dialog')
      await dialog.getByRole('button', { name: 'Create form', exact: true }).click()
      if (expectInlineValidation) {
        assert.equal(await dialog.getByRole('textbox', { name: /^Name/ }).getAttribute('aria-invalid'), 'true')
        await dialog.getByRole('alert').getByText('Required', { exact: true }).waitFor()
      }
      await shoot(tab, `flow-empty-name-${width}.png`)
      await dialog.getByRole('textbox', { name: /^Name/ }).fill('Spring fair')
      await dialog.getByRole('combobox', { name: /^People join/ }).getByRole('option', { name: 'Its own new list: Spring fair' })
        .waitFor({ state: 'attached', timeout: 60_000 })
      await dialog.getByRole('button', { name: 'Create form' }).click()
      await see(tab, 'Where messages go')
      await shoot(tab, `flow-created-${width}.png`, { fullPage: true })
      if (width >= 768) await verifyFormBack(tab, 'Contact forms', 'Spring fair', 'Where messages go')

      // A dropdown added; the preview draws it with its sample options.
      await open(tab, WEBSITE)
      await see(tab, 'Where messages go')
      await tab.getByRole('combobox', { name: 'Add a field…' }).selectOption({ label: 'Dropdown' })
      await tab.locator('iframe').first().contentFrame().getByText('First option').first().waitFor({ state: 'attached', timeout: 60_000 })
      await shoot(tab, `flow-dropdown-added-${width}.png`, { fullPage: true })

      // The embed code copied.
      await open(tab, `${WEBSITE}?tab=embed`)
      await see(tab, 'Embed code')
      await tab.locator('main').getByRole('button', { name: 'Copy code' }).click()
      await tab.locator('main').getByRole('button', { name: 'Copied' }).first().waitFor({ timeout: 60_000 })
      await shoot(tab, `flow-embed-copied-${width}.png`, { fullPage: true })

      // An unread message opened: every answer, and the reply.
      await open(tab, `${WEBSITE}?tab=messages&show=unread`)
      await see(tab, 'Unread')
      await tab.getByRole('button', { name: /^Open the message from / }).first().click()
      await inDialog(tab, 'Reply by email')
      await shoot(tab, `flow-message-open-${width}.png`)
    }
    assert.deepEqual(errors, [], `page errors at ${width}px`)
    await context.close()
  }
  console.log(`contact-forms: ${shots} screenshots in ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
