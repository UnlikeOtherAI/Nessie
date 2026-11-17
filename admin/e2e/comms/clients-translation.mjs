import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from './browser-context.mjs'
import { createCommsFixtures } from './fixtures.mjs'

const locales = ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it']
const viewports = [[1280, 900], [390, 844]]
const inboundClientMessage = 'Xin chào, tôi cần giúp đỡ với chuyến giao hàng ngày mai. '
  + 'Vui lòng bao gồm số lượng pallet và biểu mẫu hải quan vì hãng vận chuyển '
  + 'cần mọi thứ trước buổi trưa.'
const inboundOperatorTranslation = 'Hello, I need help with tomorrow’s delivery. '
  + 'Please include the pallet count and customs forms, because the carrier needs everything before noon.'
const operatorReply = 'Thanks Casey. I will send the plan tomorrow. '
  + 'I will also include the pallet count, customs forms, and the carrier’s deadline '
  + 'so everything is in one place.'
const clientReply = 'Cảm ơn Casey. Tôi sẽ gửi kế hoạch vào ngày mai. '
  + 'Tôi cũng sẽ bao gồm số lượng pallet, biểu mẫu hải quan và thời hạn của hãng '
  + 'vận chuyển để mọi thứ ở cùng một nơi.'
// Written straight in the client's language: the review finds nothing to translate.
const replyInClientLanguage = 'Cảm ơn Casey, tôi sẽ kiểm tra ngay.'
const shots = process.env.COMMS_SHOTS_DIR
  || join(homedir(), '.nessie', 'testing', 'clients-translation')
await mkdir(shots, { recursive: true })

const admin = await startAdmin()
const browser = withShellBoot(await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_PATH || undefined,
}))
const json = (route, data) => route.fulfill({
  contentType: 'application/json',
  body: JSON.stringify({ data }),
})

const refuse = (route, code) => route.fulfill({
  status: 409,
  contentType: 'application/json',
  body: JSON.stringify({ error: { code, message: 'Changed; reload.' } }),
})

const translationResult = (body, sourceLanguage, targetLanguage) => ({
  body,
  cached: false,
  model: 'gpt-6-luna',
  provider: 'openai',
  sourceLanguage,
  targetLanguage,
})

const createTranslationPage = async (width, height, locale = 'en-GB') => {
  const fixture = createCommsFixtures()
  const { context, page } = await createCommsPage(browser, fixture, width, height)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    // A refusal the page handles is still logged by the browser as a failed load.
    if (message.type() === 'error' && !message.text().includes('status of 409')) errors.push(message.text())
  })
  page.on('response', (response) => {
    if (response.status() >= 500) errors.push(`${response.status()} ${response.url()}`)
  })
  await context.addInitScript((language) => localStorage.setItem('nessie.language', language), locale)
  let preferences = {
    clientsSpokenLanguages: ['en', 'vi'],
    clientsTranslationLanguage: 'en',
    clientsTranslationMode: 'on_request',
  }
  let settings = {
    teamId: fixture.ids.team,
    enabled: true,
    modelTier: 'low',
    revision: 1,
    canManage: true,
    availableTiers: [{
      tier: 'low',
      provider: 'openai',
      model: 'gpt-6-luna',
      providerDisplayName: 'OpenAI',
      displayName: 'GPT-6 Luna',
      effort: 'low',
      estimate: null,
    }],
  }
  let conversationTranslation = {
    mode: 'inherit',
    targetLanguage: 'en',
    active: false,
    available: true,
  }
  let contactPolicy = {
    languages: ['vi'],
    preferredLanguage: 'vi',
    handling: 'translation_allowed',
    revision: 1,
  }
  const preferenceWrites = []
  const contactWrites = []
  const settingsWrites = []
  const replyTranslations = []

  await context.route('**/api/auth/me', (route, request) => fixture.respond({
    fulfill: (options) => {
      const response = JSON.parse(options.body)
      response.data.user.preferences = preferences
      return route.fulfill({ ...options, body: JSON.stringify(response) })
    },
  }, request))
  await context.route('**/api/auth/me/preferences', (route, request) => fixture.respond({
    fulfill: (options) => {
      preferences = { ...preferences, ...request.postDataJSON() }
      preferenceWrites.push(request.postDataJSON())
      const response = JSON.parse(options.body)
      response.data.user.preferences = preferences
      return route.fulfill({ ...options, body: JSON.stringify(response) })
    },
  }, request))
  await context.route('**/api/comms/translation/settings', (route, request) => {
    if (request.method() === 'PATCH') {
      const { expectedRevision, ...body } = request.postDataJSON()
      settingsWrites.push({ ...body, expectedRevision })
      if (expectedRevision !== settings.revision) return refuse(route, 'TRANSLATION_SETTINGS_CHANGED')
      settings = { ...settings, ...body, revision: settings.revision + 1 }
    }
    return json(route, settings)
  })
  await context.route(`**/api/comms/conversations/${fixture.ids.conversation}`, (route, request) =>
    fixture.respond({
      fulfill: (options) => {
        const response = JSON.parse(options.body)
        response.data.translation = conversationTranslation
        response.data.clientLanguagePolicy = contactPolicy
        response.data.messages = response.data.messages.map((message) => message.id === fixture.ids.inbound
          ? {
              ...message,
              body: inboundClientMessage,
            }
          : message)
        return route.fulfill({ ...options, body: JSON.stringify(response) })
      },
    }, request))
  await context.route(`**/api/comms/conversations/${fixture.ids.conversation}/translation`, (route, request) => {
    const body = request.postDataJSON()
    conversationTranslation = {
      ...conversationTranslation,
      ...body,
      active: body.mode === 'translate',
    }
    return json(route, conversationTranslation)
  })
  await context.route('**/api/comms/conversations/*/messages/*/translation', (route, request) => {
    const targetLanguage = request.postDataJSON().targetLanguage
    const messageId = new URL(request.url()).pathname.split('/').at(-2)
    const isVietnameseMessage = messageId === fixture.ids.inbound
    const body = isVietnameseMessage ? inboundOperatorTranslation : fixture.messageBody(messageId)
    if (!body) throw new Error(`Missing translation fixture message ${messageId}`)
    return json(route, translationResult(
      body,
      isVietnameseMessage ? 'vi' : 'en',
      targetLanguage,
    ))
  })
  // The next outbound translation can be held open, to see the composer while it runs, or refused.
  let nextTranslation = 'answer'
  let releaseTranslation = () => undefined
  await context.route('**/api/comms/conversations/*/reply-translation', async (route, request) => {
    const { body, targetLanguage } = request.postDataJSON()
    replyTranslations.push({ body, targetLanguage })
    const outcome = nextTranslation
    nextTranslation = 'answer'
    if (outcome === 'hold') await new Promise((resolve) => { releaseTranslation = resolve })
    if (outcome === 'refuse') return route.fulfill({ status: 503, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'TRANSLATION_UNAVAILABLE', message: 'Unavailable' } }) })
    return body === replyInClientLanguage
      ? json(route, translationResult(body, 'vi', targetLanguage))
      : json(route, translationResult(clientReply, 'en', targetLanguage))
  })
  await context.route(`**/api/comms/contacts/${fixture.ids.contact}`, (route, request) => fixture.respond({
    fulfill: (options) => {
      const response = JSON.parse(options.body)
      response.data.contact.languagePolicy = contactPolicy
      return route.fulfill({ ...options, body: JSON.stringify(response) })
    },
  }, request))
  let failNextPolicy = false
  await context.route(`**/api/comms/contacts/${fixture.ids.contact}/language-policy`, (route, request) => {
    const body = request.postDataJSON()
    contactWrites.push(body)
    if (failNextPolicy) {
      failNextPolicy = false
      return route.fulfill({ status: 503, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'Unavailable' } }) })
    }
    if (body.revision !== contactPolicy.revision) return refuse(route, 'CONTACT_LANGUAGE_POLICY_CHANGED')
    contactPolicy = { ...body, revision: contactPolicy.revision + 1 }
    return json(route, contactPolicy)
  })
  return { contactWrites, context, errors, fixture, page, preferenceWrites, replyTranslations, settingsWrites,
    nextTranslation: (outcome) => { nextTranslation = outcome },
    releaseTranslation: () => releaseTranslation(),
    failNextPolicy: () => { failNextPolicy = true },
    setContactPolicy: (next) => { contactPolicy = next },
    setSettings: (next) => { settings = { ...settings, ...next } },
  }
}

const assertPage = async (page) => {
  assert.deepEqual(await page.evaluate(() => ({
    horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
    rawTranslationKey: document.body.innerText.includes('translation.'),
  })), { horizontalOverflow: false, rawTranslationKey: false })
}

const failWith = async (page, errors, name, error) => {
  await page.screenshot({ path: join(shots, `${name}-failed.png`), fullPage: true }).catch(() => undefined)
  process.stderr.write(`${(await page.locator('body').innerText().catch(() => '')).slice(0, 5_000)}\n`)
  process.stderr.write(`${errors.join('\n')}\n`)
  throw error
}

const waitFor = async (check, message) => {
  const deadline = Date.now() + 10_000
  while (!check()) {
    if (Date.now() > deadline) throw new Error(message)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

try {
  await warmAdmin(browser, '/comms/translation-settings')
  // Every locale: each control is there, no Save button, no paragraph of mechanism, no raw key.
  for (const [width, height] of viewports) {
    for (const locale of locales) {
      const { context, errors, page } = await createTranslationPage(width, height, locale)
      try {
        await page.goto(`${adminUrl}/comms/translation-settings`, { waitUntil: 'domcontentloaded' })
        const words = JSON.parse(readFileSync(new URL(`../../src/i18n/locales/${locale}/comms.json`, import.meta.url)))
        // The page's own title: the shell carries a second, screen-reader-only h1.
        await page.getByRole('heading', { exact: true, level: 1, name: words.translation.settingsTitle }).waitFor()
        // The team picks a level; the option names the model it runs on.
        const level = page.getByRole('combobox', { name: words.translation.level, exact: true })
        await level.waitFor()
        assert.equal(await level.inputValue(), 'low')
        assert.match(await level.locator('option:checked').innerText(), /GPT-6 Luna · OpenAI$/)
        assert.equal(await page.getByRole('switch', { name: words.translation.teamTranslation, exact: true }).count(), 1,
          'the team section is one switch')
        assert.equal(await page.locator('main button.admin-button-primary').count(), 0,
          'every control saves when it is changed; nothing needs a Save button')
        await assertPage(page)
        await page.screenshot({ path: join(shots, `settings-${locale}-${width}.png`), fullPage: true })
        process.stdout.write(`PASS settings ${locale} ${width}px\n`)
      } catch (error) {
        await failWith(page, errors, `settings-${locale}-${width}`, error)
      } finally {
        await context.close()
      }
    }
  }

  // Each change saves on its own; the team switch carries the revision it read.
  for (const [width, height] of viewports) {
    const { context, errors, page, preferenceWrites, setSettings, settingsWrites } =
      await createTranslationPage(width, height)
    try {
      // The shell writes its own preferences (the font scale); only these settings' writes count here.
      const writes = () => preferenceWrites.filter((write) =>
        Object.keys(write).some((key) => key.startsWith('clients')))
      await page.goto(`${adminUrl}/comms/translation-settings`, { waitUntil: 'domcontentloaded' })
      const spoken = page.getByRole('group', { name: 'Languages you speak' })
      await spoken.getByText('Vietnamese', { exact: true }).waitFor()
      await spoken.getByRole('combobox', { name: 'Add a language' }).selectOption('fr')
      await waitFor(() => writes().length === 1, 'adding a language did not save')
      assert.deepEqual(writes()[0], { clientsSpokenLanguages: ['en', 'vi', 'fr'] })
      await page.getByRole('status').filter({ hasText: 'Saved' }).first().waitFor()
      await spoken.getByRole('button', { name: 'Remove Vietnamese' }).click()
      await waitFor(() => writes().length === 2, 'removing a language did not save')
      assert.deepEqual(writes()[1], { clientsSpokenLanguages: ['en', 'fr'] })
      await page.getByRole('combobox', { name: 'Default for new conversations' }).selectOption('automatic')
      await waitFor(() => writes().length === 3, 'the default mode did not save')
      assert.deepEqual(writes()[2], { clientsTranslationMode: 'automatic' })
      await page.getByRole('combobox', { name: 'Translate customer messages into' }).selectOption('fr')
      await waitFor(() => writes().length === 4, 'the reading language did not save')
      assert.deepEqual(writes()[3], { clientsTranslationLanguage: 'fr' })

      const team = page.getByRole('switch', { name: 'AI translation for this team' })
      assert.equal(await team.getAttribute('aria-checked'), 'true')
      await team.click()
      await waitFor(() => settingsWrites.length === 1, 'the team switch did not save')
      assert.deepEqual(settingsWrites[0], { enabled: false, modelTier: 'low', expectedRevision: 1 })
      await page.waitForFunction(() => document.querySelector('[role="switch"]')?.getAttribute('aria-checked')
        === 'false')
      await page.screenshot({ path: join(shots, `settings-saved-${width}.png`), fullPage: true })
      // Someone else turns it back on; the next press is refused and the page shows their choice.
      setSettings({ enabled: true, revision: 5 })
      await team.click()
      await page.getByText('Updated by someone else just now', { exact: true }).waitFor()
      await page.waitForFunction(() => document.querySelector('[role="switch"]')?.getAttribute('aria-checked')
        === 'true')
      assert.equal(settingsWrites.at(-1).expectedRevision, 2)
      await page.screenshot({ path: join(shots, `settings-changed-elsewhere-${width}.png`), fullPage: true })
      await team.click()
      await waitFor(() => settingsWrites.length === 3, 'the switch did not save after a reload')
      assert.equal(settingsWrites.at(-1).expectedRevision, 5)
      assert.equal(await page.getByText('Updated by someone else just now').count(), 0,
        'the notice outlives the next change')
      assert.deepEqual(errors, [])
      process.stdout.write(`PASS settings save on change ${width}px\n`)
    } catch (error) {
      await failWith(page, errors, `settings-save-${width}`, error)
    } finally {
      await context.close()
    }
  }

  for (const [width, height] of viewports) {
    const { context, errors, fixture, nextTranslation, page, releaseTranslation, replyTranslations } =
      await createTranslationPage(width, height)
    try {
      const url = `${adminUrl}/comms/conversations/${fixture.ids.conversation}`
      await page.goto(url, { waitUntil: 'domcontentloaded' })
      await page.getByText(inboundClientMessage, { exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Translate reply' }).count(), 0,
        'translation is the conversation’s switch, not a second button beside Send')
      await page.getByRole('button', { name: 'Translate this conversation' }).click()
      await page.getByText(inboundOperatorTranslation, { exact: true }).first().waitFor()
      await page.getByText('Customer wrote in Vietnamese', { exact: true }).first().waitFor()
      const inboundAlternate = page.locator('.comms-bubble-alternate').filter({ hasText: inboundClientMessage })
      const inboundAlternateBody = inboundAlternate.locator('.comms-bubble-alternate-body')
      assert.equal(await inboundAlternateBody.locator('.comms-bubble-language-flag').innerText(), '🇻🇳')
      assert.equal((await inboundAlternateBody.textContent())?.replace('🇻🇳', '').trim(), inboundClientMessage)

      const reply = page.getByRole('textbox', { name: 'Reply' })
      await reply.fill(operatorReply)
      await page.getByText('Replies are sent in Vietnamese', { exact: true }).waitFor()
      await page.screenshot({ path: join(shots, `composer-translated-${width}.png`), fullPage: true })
      // Send translates the reply as it goes out; there is nothing to review first.
      const composer = page.locator('.admin-compose')
      const send = page.getByRole('button', { name: 'Send', exact: true })
      nextTranslation('hold')
      await send.click()
      await composer.getByText('Translating…', { exact: true }).waitFor()
      assert.equal(await send.isDisabled(), true, 'Send waits for the translation')
      assert.equal(await reply.isDisabled(), true, 'the words being translated are not edited under it')
      await composer.screenshot({ path: join(shots, `composer-translating-${width}.png`) })
      releaseTranslation()
      assert.equal(await page.getByRole('dialog').count(), 0, 'a translated reply opens no review')
      assert.deepEqual(replyTranslations.at(-1), { body: operatorReply, targetLanguage: 'vi' })
      await page.getByText(operatorReply, { exact: true }).waitFor()
      const alternate = page.getByText('Sent to customer in Vietnamese', { exact: true }).locator('..')
      const alternateBody = alternate.locator('.comms-bubble-alternate-body')
      assert.equal(await alternateBody.locator('.comms-bubble-language-flag').innerText(), '🇻🇳')
      assert.equal((await alternateBody.textContent())?.replace('🇻🇳', '').trim(), clientReply)
      await alternate.getByRole('button', { name: 'Show more', exact: true }).waitFor()
      assert.equal(await alternateBody.getAttribute('data-clamped'), 'true')
      await alternate.getByRole('button', { name: 'Show more', exact: true }).click()
      assert.equal(await alternateBody.getAttribute('data-clamped'), null)
      await alternate.getByRole('button', { name: 'Show less', exact: true }).click()
      assert.equal(await alternateBody.getAttribute('data-clamped'), 'true')
      const replyCalls = () => fixture.calls.filter((call) => call.method === 'POST'
        && call.pathname.endsWith('/replies'))
      const replyBody = JSON.parse(replyCalls()[0].body)
      assert.equal(replyBody.body, clientReply)
      assert.deepEqual(replyBody.translationSource, {
        body: operatorReply,
        sourceLanguage: 'en',
        targetLanguage: 'vi',
      })

      // A translation that fails sends nothing and leaves the words where they were.
      nextTranslation('refuse')
      await reply.fill(operatorReply)
      await send.click()
      await page.getByText('Could not translate the reply. It was not sent.', { exact: true }).waitFor()
      assert.equal(await reply.inputValue(), operatorReply)
      assert.equal(await reply.isEditable(), true)
      assert.equal(replyCalls().length, 1, 'a reply that could not be translated was sent')
      await page.screenshot({ path: join(shots, `translation-failed-${width}.png`), fullPage: true })

      // A reply already in the client's language goes out as written.
      await reply.fill(replyInClientLanguage)
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await waitFor(() => replyCalls().length === 2, 'a reply in the client’s language was not sent')
      const asWritten = JSON.parse(replyCalls()[1].body)
      assert.equal(asWritten.body, replyInClientLanguage)
      assert.equal(asWritten.translationSource, undefined)
      await page.getByText(replyInClientLanguage, { exact: true }).first().waitFor()
      assert.equal(await page.getByRole('dialog').count(), 0)

      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByText(inboundOperatorTranslation, { exact: true }).first().waitFor()
      await page.getByText('Customer wrote in Vietnamese', { exact: true }).first().waitFor()
      await page.getByText(operatorReply, { exact: true }).waitFor()
      await page.getByText('Sent to customer in Vietnamese', { exact: true }).waitFor()
      const reloadedAlternate = page.getByText('Sent to customer in Vietnamese', { exact: true }).locator('..')
      assert.equal(await reloadedAlternate.locator('.comms-bubble-alternate-body')
        .getAttribute('data-clamped'), 'true')
      assert.equal(await page.locator('.comms-bubble-alternate').filter({ hasText: inboundClientMessage })
        .locator('.comms-bubble-language-flag').innerText(), '🇻🇳')
      assert.equal(await reloadedAlternate.locator('.comms-bubble-language-flag').innerText(), '🇻🇳')
      await assertPage(page)
      await page.screenshot({ path: join(shots, `conversation-${width}.png`), fullPage: true })
      process.stdout.write(`PASS conversation round trip ${width}px\n`)
    } catch (error) {
      await failWith(page, errors, `conversation-${width}`, error)
    } finally {
      await context.close()
    }
  }

  for (const [width, height] of viewports) {
    const { contactWrites, context, errors, failNextPolicy, fixture, page, setContactPolicy } =
      await createTranslationPage(width, height)
    try {
      await page.goto(`${adminUrl}/comms/customers/${fixture.ids.contact}`, { waitUntil: 'domcontentloaded' })
      const speaks = page.getByRole('group', { name: 'Languages this client speaks' })
      await speaks.getByText('Vietnamese', { exact: true }).waitFor()
      // A contact not in the CRM yet keeps its own page, which says so first.
      await page.getByText('Not in your CRM yet.', { exact: true }).waitFor()
      assert.equal(await page.getByRole('heading', { name: 'CRM record' }).count(), 0,
        'the contact page draws no CRM record of its own')
      assert.equal(await page.getByText('Reply in', { exact: true }).count(), 0,
        'one language leaves nothing to choose replies in')
      assert.equal(await page.getByRole('button', { name: /Save/ }).count(), 0, 'the section saves as it changes')
      // One on/off setting, so a switch that saves when pressed.
      const only = page.getByRole('switch',
        { name: 'Only people who speak one of these languages may handle this client' })
      const isOn = async () => (await only.getAttribute('aria-checked')) === 'true'
      await only.click()
      await waitFor(() => contactWrites.length === 1, 'the routing rule did not save')
      assert.deepEqual(contactWrites[0], { languages: ['vi'], preferredLanguage: 'vi',
        handling: 'shared_language_required', revision: 1 })
      await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
      await speaks.getByRole('combobox', { name: 'Add a language' }).selectOption('en')
      await waitFor(() => contactWrites.length === 2, 'adding a language did not save')
      assert.deepEqual(contactWrites[1], { languages: ['vi', 'en'], preferredLanguage: 'vi',
        handling: 'shared_language_required', revision: 2 })
      const replyIn = page.getByRole('combobox', { name: 'Reply in' })
      await replyIn.waitFor()
      assert.equal(await replyIn.inputValue(), 'vi')
      await replyIn.selectOption('en')
      await waitFor(() => contactWrites.length === 3, 'the reply language did not save')
      assert.equal(contactWrites[2].preferredLanguage, 'en')
      assert.equal(contactWrites[2].revision, 3)
      await assertPage(page)
      await page.getByRole('heading', { name: 'Languages', exact: true }).scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(shots, `client-languages-${width}.png`), fullPage: true })

      // Someone else changes the client while this page is open: the next change is refused,
      // the section shows what they saved and says so once.
      setContactPolicy({ languages: ['fr'], preferredLanguage: null,
        handling: 'translation_allowed', revision: 9 })
      await speaks.getByRole('button', { name: 'Remove English' }).click()
      await page.getByText('Updated by someone else just now', { exact: true }).waitFor()
      await speaks.getByText('French', { exact: true }).waitFor()
      assert.equal(await speaks.getByRole('button', { name: 'Remove Vietnamese' }).count(), 0)
      assert.equal(await isOn(), false)
      assert.equal(contactWrites.at(-1).revision, 4)
      await page.screenshot({ path: join(shots, `client-languages-changed-${width}.png`), fullPage: true })
      await only.click()
      await waitFor(() => contactWrites.length === 5, 'the change after a reload did not save')
      assert.deepEqual(contactWrites[4], { languages: ['fr'], preferredLanguage: null,
        handling: 'shared_language_required', revision: 9 })
      assert.equal(await page.getByText('Updated by someone else just now').count(), 0,
        'the notice outlives the next change')
      assert.deepEqual(errors, [])

      // A save that fails draws the control back and offers to send it again.
      const checkedBecomes = async (value) => {
        for (let tries = 0; tries < 200 && await isOn() !== value; tries += 1) await page.waitForTimeout(50)
        assert.equal(await isOn(), value)
      }
      failNextPolicy()
      await only.click()
      await page.getByText('Couldn’t save.').waitFor()
      await checkedBecomes(true)
      await page.screenshot({ path: join(shots, `client-languages-failed-${width}.png`), fullPage: true })
      await page.getByRole('button', { name: 'Retry', exact: true }).click()
      await waitFor(() => contactWrites.length === 7, 'Retry did not send the change again')
      assert.deepEqual(contactWrites[6], { languages: ['fr'], preferredLanguage: null,
        handling: 'translation_allowed', revision: 10 })
      await checkedBecomes(false)
      process.stdout.write(`PASS client languages ${width}px\n`)
    } catch (error) {
      await failWith(page, errors, `client-languages-${width}`, error)
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
  await admin.stop()
}
