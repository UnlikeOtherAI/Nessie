import { mkdir } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { adminUrl, startAdmin } from '../connected-mail/servers.mjs'
import { createCommsFixtures } from './fixtures.mjs'
import { createCommsPage } from './page.mjs'

const assert = (value, message) => { if (!value) throw new Error(message) }
// The toolbar unfolds under the editor once the composer has focus; boxes are read after it has.
const unfolded = (page) => page.waitForFunction(() => {
  const bar = document.querySelector('.admin-compose-bar')
  return document.querySelector('.admin-compose')?.dataset.expanded === 'true'
    && (bar?.getBoundingClientRect().height ?? 0) >= 40
})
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
    await context.route('**/api/v1/comms/conversations/*/email-draft', async (route, request) => {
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
    const ai = page.getByRole('button', { name: 'Draft with AI', exact: true })
    const direct = page.getByRole('button', { name: 'Send', exact: true })
    // The toolbar, Draft with AI among it, unfolds once the composer has focus.
    const draftWithAi = async () => { await editor.click(); await ai.click() }
    await editor.click()
    await unfolded(page)
    assert(await ai.isEnabled(), 'Draft with AI must work on older email without an Outbox anchor')
    assert(await page.getByRole('button', { name: 'Prepare in Outbox' }).count() === 0,
      'Older email should not open an Outbox follow-up without an eligible message')
    assert(await direct.isDisabled(), 'An empty direct reply must not send')
    const aiBox = await ai.boundingBox(), sendBox = await direct.boundingBox()
    assert(aiBox.x < sendBox.x && Math.abs(aiBox.y + aiBox.height / 2 - (sendBox.y + sendBox.height / 2)) < 4,
      `Draft with AI sits in the toolbar, on the row of Send and left of it: ${JSON.stringify([aiBox, sendBox])}`)
    await page.screenshot({ path: join(shots, `${width}-email-actions.png`), fullPage: true })
    const verbatim = '  Hi Casey,\n\nI will check.  \n'
    await editor.fill(verbatim)
    await direct.click()
    await page.getByText('Reply sent.', { exact: true }).waitFor()
    const reply = JSON.parse(replies()[0].body)
    assert(reply.body === verbatim, 'Direct send changed the typed text')
    assert(reply.inReplyToMessageId === fixture.ids.inbound, 'Direct send did not use the latest inbound message')
    await editor.fill('napiš že schůzka je v 15 pls')
    await draftWithAi()
    const dialog = page.getByRole('dialog', { name: 'Email draft', exact: true })
    const message = dialog.getByRole('textbox', { name: 'Message', exact: true })
    await message.waitFor()
    assert(requests.at(-1).body === 'napiš že schůzka je v 15 pls', 'AI did not receive the typed brief')
    assert(requests.at(-1).inReplyToMessageId === fixture.ids.inbound, 'AI did not use the latest inbound message')
    assert(replies().length === 1, 'Generating a draft sent an email')
    await dialog.getByText('casey@acme.example', { exact: true }).waitFor()
    const edited = 'Hi Casey, the meeting is at 15:30.'
    await message.fill(edited)
    await page.screenshot({ path: join(shots, `${width}-email-draft.png`), fullPage: true })
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await draftWithAi()
    await message.waitFor()
    assert((await message.innerText()).trim() === edited, 'Email edits did not survive reload')
    assert(requests.length === 1, 'Reopening the saved draft generated another reply')
    await message.fill('')
    assert(await dialog.getByRole('button', { name: 'Send email', exact: true }).isDisabled(), 'An empty draft can send')
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await draftWithAi()
    await message.waitFor()
    assert((await message.innerText()).trim() === '' && requests.length === 1, 'Clearing the draft was lost on reload')
    await message.fill(edited)
    await dialog.getByRole('button', { name: 'Send email', exact: true }).click()
    await page.getByText('Reply sent.', { exact: true }).waitFor()
    assert(JSON.parse(replies()[1].body).body === edited, 'The email card did not send the edited text')
    await draftWithAi()
    await message.waitFor()
    assert(requests.at(-1).body === '', 'An empty composer should draft from the conversation')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    assert(replies().length === 2, 'Cancelling sent an email')
    refuse = true
    await editor.fill('Keep this text after a failed draft')
    await draftWithAi()
    await page.getByText('Could not draft an email. Try again.', { exact: true }).waitFor()
    assert(await editor.inputValue() === 'Keep this text after a failed draft', 'A draft failure lost the brief')
    await page.getByRole('tab', { name: 'Note', exact: true }).click()
    assert(await ai.count() === 0, 'A note offers Draft with AI')
    assert(errors.length === 0, errors.join('\n'))
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Horizontal overflow')
    await context.close()
    process.stdout.write(`${width}px Draft with AI and direct send passed\n`)
  }
  for (const locale of ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']) {
    const words = JSON.parse(readFileSync(new URL(`../../src/i18n/locales/${locale}/comms.json`, import.meta.url)))
    const fixture = createCommsFixtures()
    const { context, page } = await createCommsPage(browser, fixture, 320, 844)
    await context.addInitScript((language) => localStorage.setItem('nessie.language', language), locale)
    await page.goto(`${adminUrl}/comms/conversations/${fixture.ids.conversation}`, { waitUntil: 'domcontentloaded' })
    const ai = page.getByRole('button', { name: words.composer.draftWithAi, exact: true })
    const direct = page.getByRole('button', { name: words.composer.send, exact: true })
    await page.getByRole('textbox', { name: words.reader.reply, exact: true }).click()
    await unfolded(page)
    const aiBox = await ai.boundingBox(), sendBox = await direct.boundingBox()
    assert(aiBox.x + aiBox.width <= sendBox.x
      && Math.abs(aiBox.y + aiBox.height / 2 - (sendBox.y + sendBox.height / 2)) < 4,
    `${locale}: Draft with AI is not on the row of Send, left of it`)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${locale}: overflow`)
    if (locale === 'de') await page.screenshot({ path: join(shots, '320-german-actions.png'), fullPage: true })
    await context.close()
  }
  process.stdout.write('Draft with AI layout passed in all seven locales\n')
} finally { await browser.close(); await admin.stop() }
