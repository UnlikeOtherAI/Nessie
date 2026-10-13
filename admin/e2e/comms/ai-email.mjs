import { mkdir } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { adminUrl, startAdmin } from '../connected-mail/servers.mjs'
import { createCommsFixtures } from './fixtures.mjs'
import { createCommsPage } from './page.mjs'

const assert = (value, message) => { if (!value) throw new Error(message) }
const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'ai-email')
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  for (const width of [1280, 390, 320]) {
    const fixture = createCommsFixtures()
    const { context, page } = await createCommsPage(browser, fixture, width, 900)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    let requests = []
    let refuse = false
    await context.route('**/api/comms/conversations/*/email-draft', async (route, request) => {
      const input = request.postDataJSON()
      requests.push(input)
      if (refuse) return route.fulfill({ status: 503, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'MODEL_UNAVAILABLE', message: 'Unavailable' } }) })
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: {
        ...input, mailboxAddress: 'support@example.com', to: ['casey@acme.example'],
        subject: 'Launch checklist', body: 'Hi Casey,\n\nThe launch meeting is at 15:00.\n\nAlex',
      } }) })
    })
    const replies = () => fixture.calls.filter((call) => call.method === 'POST' && call.pathname.endsWith('/replies'))
    await page.goto(`${adminUrl}/comms/conversations/${fixture.ids.conversation}`, { waitUntil: 'domcontentloaded' })
    const editor = page.getByRole('textbox', { name: 'Reply', exact: true })
    await editor.waitFor()
    const ai = page.getByRole('button', { name: 'AI Email', exact: true })
    const direct = page.getByRole('button', { name: 'Send as it is', exact: true })
    assert(await ai.isEnabled(), 'AI Email must work with an empty brief')
    assert(await direct.isDisabled(), 'An empty direct reply must not send')
    const aiBox = await ai.boundingBox(), sendBox = await direct.boundingBox()
    assert(aiBox.x < sendBox.x, 'AI Email must be left of Send as it is')
    await page.screenshot({ path: join(shots, `${width}-email-actions.png`), fullPage: true })
    const verbatim = '  Hi Casey,\n\nI will check.  \n'
    await editor.fill(verbatim)
    await direct.click()
    await page.getByText('Reply sent.', { exact: true }).waitFor()
    assert(JSON.parse(replies()[0].body).body === verbatim, 'Direct send changed the typed text')
    await editor.fill('napiš že schůzka je v 15 pls')
    await ai.click()
    const dialog = page.getByRole('dialog', { name: 'AI Email', exact: true })
    const message = dialog.getByRole('textbox', { name: 'Message', exact: true })
    await message.waitFor()
    assert(requests.at(-1).body === 'napiš že schůzka je v 15 pls', 'AI did not receive the typed brief')
    assert(replies().length === 1, 'Generating a draft sent an email')
    assert(await dialog.getByRole('textbox', { name: 'To', exact: true }).inputValue() === 'casey@acme.example',
      'Email card lost its reply recipient')
    const edited = 'Hi Casey,\n\nThe meeting is at 15:30.\n\nAlex'
    await message.fill(edited)
    await page.screenshot({ path: join(shots, `${width}-email-draft.png`), fullPage: true })
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'AI Email', exact: true }).click()
    await message.waitFor()
    assert(await message.inputValue() === edited, 'Email edits did not survive reload')
    assert(requests.length === 1, 'Reopening the saved draft generated another reply')
    await message.fill('')
    assert(await dialog.getByRole('button', { name: 'Send email', exact: true }).isDisabled(), 'An empty draft can send')
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'AI Email', exact: true }).click()
    await message.waitFor()
    assert(await message.inputValue() === '' && requests.length === 1, 'Clearing the draft was lost on reload')
    await message.fill(edited)
    await dialog.getByRole('button', { name: 'Send email', exact: true }).click()
    await page.getByText('Reply sent.', { exact: true }).waitFor()
    assert(JSON.parse(replies()[1].body).body === edited, 'The email card did not send the edited text')
    await page.getByRole('button', { name: 'AI Email', exact: true }).click()
    await message.waitFor()
    assert(requests.at(-1).body === '', 'An empty composer should draft from the conversation')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    assert(replies().length === 2, 'Cancelling sent an email')
    refuse = true
    await editor.fill('Keep this text after a failed draft')
    await ai.click()
    await page.getByText('Could not prepare an email reply. Try again.', { exact: true }).waitFor()
    assert(await editor.inputValue() === 'Keep this text after a failed draft', 'A draft failure lost the brief')
    await page.getByRole('tab', { name: 'Internal note', exact: true }).click()
    assert(await ai.count() === 0, 'Internal notes offer AI Email')
    assert(errors.length === 0, errors.join('\n'))
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Horizontal overflow')
    await context.close()
    process.stdout.write(`${width}px AI Email and direct send passed\n`)
  }
  for (const locale of ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']) {
    const words = JSON.parse(readFileSync(new URL(`../../src/i18n/locales/${locale}/comms.json`, import.meta.url)))
    const fixture = createCommsFixtures()
    const { context, page } = await createCommsPage(browser, fixture, 320, 844)
    await context.addInitScript((language) => localStorage.setItem('nessie.language', language), locale)
    await page.goto(`${adminUrl}/comms/conversations/${fixture.ids.conversation}`, { waitUntil: 'domcontentloaded' })
    const ai = page.getByRole('button', { name: words.composer.aiEmail, exact: true })
    const direct = page.getByRole('button', { name: words.composer.sendAsIs, exact: true })
    await ai.waitFor()
    const aiBox = await ai.boundingBox(), sendBox = await direct.boundingBox()
    assert(aiBox.x < sendBox.x && Math.abs(aiBox.y - sendBox.y) < 2, `${locale}: email actions do not share a row`)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${locale}: overflow`)
    if (locale === 'de') await page.screenshot({ path: join(shots, '320-german-actions.png'), fullPage: true })
    await context.close()
  }
  process.stdout.write('Email action layout passed in all seven locales\n')
} finally { await browser.close(); await admin.stop() }
