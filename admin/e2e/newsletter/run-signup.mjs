import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { verifyFormBack } from './detail-back.mjs'
import { verifyHostedOutcome } from './hosted-outcomes.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { verifyListRecovery } from './list-recovery.mjs'
import { verifyPeopleResults } from '../comms/people-results.mjs'

/**
 * Pictures of Clients › Newsletter › Signup forms over the newsletter
 * fixture's mocked API at 1280 and 390 px — the forms tab in each state, a
 * form's three tabs, the hosted page and its three landings, every dialog —
 * then the journeys a person makes: a first form made with a new list, a
 * field added and the preview following it, the look changed, the embed code
 * copied, the signups searched and one sent the confirmation again. Each screen must
 * render its headline without a page error; the mocked API throws one for any
 * request the contract would refuse.
 */
const output = resolve(process.env.NEWSLETTER_SHOTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/newsletter-signup'))
const FIXTURE = `${ADMIN_URL}/e2e/newsletter/index.html`
const page = (path, query = '') => `path=${encodeURIComponent(path)}${query ? `&${query}` : ''}`

const FORMS = '/comms/newsletter?tab=forms'
const form = (serial) => `/comms/newsletter/forms/80000000-0000-4000-8000-${String(serial).padStart(12, '0')}`
const WEBSITE = form(1)
const WORKSHOP = form(2)
const BLOCKED = form(3)
const HOSTED = '/newsletter/subscribe/80000000-0000-4000-8000-000000000001'

const SCREENS = [
  { headline: 'Let people sign up themselves', name: 'forms-first-time', query: page(FORMS, 'state=empty') },
  { headline: 'Website footer', name: 'forms-list', query: page(FORMS) },
  { headline: 'Website footer', name: 'forms-list-no-help', query: page(FORMS, 'help=0') },
  { headline: 'The signup forms could not be loaded', name: 'forms-failed', query: page(FORMS, 'state=failing') },
  { dialog: 'New signup form', name: 'dialog-new-form', open: 'New signup form', query: page(FORMS) },
  { headline: 'Who joins where', name: 'form-setup', query: page(WEBSITE) },
  { headline: 'Who joins where', name: 'form-setup-horizontal', query: page(WORKSHOP) },
  { headline: 'Spam protection', name: 'settings-protection', query: page('/comms/newsletter?tab=settings') },
  { headline: 'No mailbox can send its confirmation email', name: 'form-setup-blocked', query: page(BLOCKED) },
  { headline: 'Embed code', name: 'form-embed', query: page(`${WEBSITE}?tab=embed`) },
  { headline: 'Embed code', name: 'form-embed-blocked', query: page(`${BLOCKED}?tab=embed`) },
  { headline: 'Confirmation email sent', name: 'form-signups', query: page(`${WEBSITE}?tab=signups`) },
  { headline: 'being added', name: 'form-signups-confirmed', query: page(`${WEBSITE}?tab=signups&show=confirmed`) },
  { headline: 'The CRM asks for an approval', name: 'form-signups-blocked', query: page(`${WEBSITE}?tab=signups&show=blocked`) },
  { headline: 'Nobody has signed up yet', name: 'form-signups-nobody', query: page(`${BLOCKED}?tab=signups`) },
  { loading: 'Loading the form', name: 'form-loading', query: page(WEBSITE, 'state=loading') },
  { headline: 'does not exist any more', name: 'form-gone', query: page(form(999)) },
  { dialog: 'Delete Website footer?', name: 'dialog-delete-form', open: 'Delete', query: page(WEBSITE) },
  { headline: 'Get the Acme Coffee letter', name: 'public-form', query: page(HOSTED) },
  { headline: 'Almost finished', name: 'public-sent', query: page(`${HOSTED}/sent?email=jana%40example.cz`) },
  { headline: 'Subscription confirmed', name: 'public-confirmed', query: page(`${HOSTED}/confirmed?email=jana%40example.cz`) },
  { headline: 'Link no longer valid', name: 'public-invalid', query: page(`${HOSTED}/invalid`) },
  { headline: 'Link no longer valid', name: 'public-closed-invalid',
    query: page('/newsletter/subscribe/80000000-0000-4000-8000-000000000003/invalid') },
  { headline: 'not taking signups', name: 'public-not-accepting', query: page('/newsletter/subscribe/80000000-0000-4000-8000-000000000003') },
  { headline: 'This link is not valid', name: 'public-missing', query: page('/newsletter/subscribe/80000000-0000-4000-8000-000000000999') },
  { headline: 'acmecoffee.co.uk', name: 'channels-websites', query: page('/fixture/channels') },
  { headline: 'Confirmed 1 Oct 2026 through a signup form', name: 'record-consent-confirmed', query: page('/fixture/record') },
  { headline: 'newsletters skip them', name: 'record-consent-declined', query: page('/fixture/record', 'state=consent-declined') },
  { dialog: 'Record consent', name: 'dialog-record-consent', open: 'Record consent…', query: page('/fixture/record', 'state=consent-declined') },
]

const only = process.env.NEWSLETTER_ONLY?.split(',').map((name) => name.trim()).filter(Boolean) ?? []
const screens = only.length > 0 ? SCREENS.filter((screen) => only.includes(screen.name)) : SCREENS
const flow = process.env.NEWSLETTER_FLOW !== '0'
const expectInlineValidation = process.env.FORM_VALIDATION_EXPECT_INLINE !== '0'
const widths = (process.env.NEWSLETTER_WIDTHS ?? '1280,390').split(',').map(Number)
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
    // Copy code and Copy the brief write the clipboard; a headless context refuses that until asked.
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
      await verifyHostedOutcome(tab, screen.name, HOSTED, 'Get the Acme Coffee letter')
      if (screen.name === 'dialog-record-consent') {
        const dialog = tab.getByRole('dialog', { name: 'Record consent', exact: true })
        if (expectInlineValidation) {
          await dialog.getByRole('button', { name: 'Record consent', exact: true }).click()
          assert.equal(await dialog.getByRole('textbox').getAttribute('aria-invalid'), 'true',
            `${width}px: empty consent reason did not expose an inline field error`)
          await dialog.getByRole('alert').getByText('Required', { exact: true }).waitFor()
        }
        await shoot(tab, `dialog-record-consent-empty-reason-${width}.png`)
      }
    }

    if (screens.some(screen => screen.name === 'form-signups')) {
      await verifyPeopleResults({ tab, width, list: 'signups', open: () => open(tab, `${WEBSITE}?tab=signups`, 'state=late-people') })
    }
    if (flow) {
      await verifyListRecovery(tab, open, 'signup')
      // A first form, into a list of its own named after it; it opens on its own page with the preview drawn.
      await open(tab, FORMS, 'state=empty')
      await see(tab, 'Let people sign up themselves')
      await tab.locator('main').getByRole('button', { name: 'New signup form' }).click()
      const dialog = tab.getByRole('dialog')
      const createForm = dialog.getByRole('button', { name: 'Create form', exact: true })
      assert.equal(await createForm.isDisabled(), !expectInlineValidation)
      if (expectInlineValidation) {
        await createForm.click()
        assert.equal(await dialog.getByRole('textbox', { name: /^Name/ }).getAttribute('aria-invalid'), 'true')
        await dialog.getByRole('alert').getByText('Required', { exact: true }).waitFor()
      }
      await shoot(tab, `flow-empty-name-${width}.png`)
      await dialog.getByRole('textbox', { name: /^Name/ }).fill('Spring fair')
      await dialog.getByRole('combobox', { name: /^People join/ }).getByRole('option', { name: 'Its own new list: Spring fair' })
        .waitFor({ state: 'attached', timeout: 60_000 })
      await dialog.getByRole('button', { name: 'Create form' }).click()
      await see(tab, 'Who joins where')
      await shoot(tab, `flow-created-${width}.png`, { fullPage: true })
      if (width >= 768) await verifyFormBack(tab, 'Signup forms', 'Spring fair', 'Who joins where')

      // A field added and the preview following it; the look changed to horizontal.
      await open(tab, WEBSITE)
      await see(tab, 'Who joins where')
      // A signup form asks only who someone is, so the field offered is a second name: the family name.
      await tab.getByRole('combobox', { name: 'Add a field…' }).selectOption({ label: 'Name' })
      await tab.getByRole('textbox', { name: 'Label' }).nth(3).waitFor({ timeout: 60_000 })
      await tab.locator('iframe').first().contentFrame().getByText('Name', { exact: true }).waitFor({ timeout: 60_000 })
      await tab.getByRole('radio', { name: /^Horizontal/ }).check()
      await tab.locator('iframe').first().contentFrame().locator('.nessie-signup--horizontal').waitFor({ timeout: 60_000 })
      await shoot(tab, `flow-field-added-${width}.png`, { fullPage: true })

      // The embed code copied, and the brief for an assistant read.
      await open(tab, `${WEBSITE}?tab=embed`)
      await see(tab, 'Embed code')
      await tab.locator('main').getByRole('button', { name: 'Copy code' }).click()
      await tab.locator('main').getByRole('button', { name: 'Copied' }).first().waitFor({ timeout: 60_000 })
      await tab.getByText('Read the brief').click()
      await see(tab, 'Option C')
      await shoot(tab, `flow-embed-brief-${width}.png`, { fullPage: true })

      // Signups: a search narrows the list. The search is debounced, so wait for fewer rows.
      await open(tab, `${WEBSITE}?tab=signups`)
      await see(tab, 'Confirmation email sent')
      const menus = 'main button[aria-label^="Actions for "]'
      const before = await tab.locator(menus).count()
      await tab.getByRole('searchbox', { name: 'Search signups' }).fill('nova')
      await tab.waitForFunction(([selector, count]) => {
        const shown = document.querySelectorAll(selector).length
        return shown > 0 && shown < count
      }, [menus, before], { timeout: 60_000 })
      await shoot(tab, `flow-searched-${width}.png`)

      // Only people still to confirm can be sent the email again, so that list is opened for it.
      await open(tab, `${WEBSITE}?tab=signups&show=pending`)
      await see(tab, 'Confirmation email sent')
      await tab.getByRole('button', { name: /^Actions for / }).first().click()
      await tab.getByRole('menuitem', { name: 'Send the confirmation again' }).click()
      await see(tab, 'is on its way again')
      await shoot(tab, `flow-resent-${width}.png`)

      // A colleague marks a person as declined, and the record says so at once.
      await open(tab, '/fixture/record')
      await see(tab, 'Confirmed 1 Oct 2026')
      await tab.locator('main').getByRole('button', { name: 'Mark as declined' }).click()
      await tab.getByTestId('confirm-dialog-confirm').click()
      await see(tab, 'newsletters skip them')
      await shoot(tab, `flow-consent-declined-${width}.png`)

      // A provider's keys entered under Settings; the form's switch then stands and the preview shows the widget.
      await open(tab, '/comms/newsletter?tab=settings')
      await see(tab, 'Spam protection')
      await tab.getByRole('combobox', { name: 'Challenge provider' }).selectOption({ label: 'Cloudflare Turnstile' })
      const saveProtection = tab.locator('main').getByRole('button', { name: 'Save protection', exact: true })
      assert.equal(await saveProtection.isDisabled(), !expectInlineValidation)
      if (expectInlineValidation) {
        await saveProtection.click()
        assert.equal(await tab.getByRole('textbox', { name: /^Site key/ }).getAttribute('aria-invalid'), 'true')
        assert.equal(await tab.getByLabel(/^Secret/).getAttribute('aria-invalid'), 'true')
        await tab.getByRole('alert').getByText('Required', { exact: true }).first().waitFor()
      }
      await tab.getByRole('textbox', { name: /^Site key/ }).evaluate((field) => field.scrollIntoView({ block: 'center' }))
      await shoot(tab, `flow-protection-empty-submit-${width}.png`, { fullPage: true })
      await tab.getByRole('textbox', { name: /^Site key/ }).fill('1x00000000000000000000AA')
      await tab.getByLabel(/^Secret/).fill('1x0000000000000000000000000000000AA')
      await saveProtection.click()
      await see(tab, 'Saved.')
      await shoot(tab, `flow-protection-settings-${width}.png`, { fullPage: true })
      // A page load starts the fixture afresh, so the form is opened with the provider already saved.
      await open(tab, WEBSITE, 'state=challenge-set')
      await see(tab, 'Who joins where')
      await tab.getByRole('switch', { name: 'Managed challenge' }).click()
      await tab.locator('iframe').first().contentFrame().locator('.cf-turnstile').waitFor({ timeout: 60_000 })
      await shoot(tab, `flow-challenge-on-${width}.png`, { fullPage: true })
    }
    assert.deepEqual(errors, [], `page errors at ${width}px`)
    await context.close()
  }
  console.log(`newsletter-signup: ${shots} screenshots in ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
