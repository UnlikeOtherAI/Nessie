import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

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
const shots = process.env.COMMS_SHOTS_DIR
  || join(homedir(), '.nessie', 'testing', 'clients-translation')
await mkdir(shots, { recursive: true })

const admin = await startAdmin()
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_PATH || undefined,
})
const json = (route, data) => route.fulfill({
  contentType: 'application/json',
  body: JSON.stringify({ data }),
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
    if (message.type() === 'error') errors.push(message.text())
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
    provider: 'openai',
    model: 'gpt-6-luna',
    revision: 1,
    canManage: true,
    availableModels: [{
      provider: 'openai',
      model: 'gpt-6-luna',
      providerDisplayName: 'OpenAI',
      displayName: 'GPT-6 Luna',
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
      const body = request.postDataJSON()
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
  await context.route('**/api/comms/conversations/*/reply-translation', (route, request) => {
    const targetLanguage = request.postDataJSON().targetLanguage
    return json(route, translationResult(
      clientReply,
      'en',
      targetLanguage,
    ))
  })
  await context.route(`**/api/comms/contacts/${fixture.ids.contact}`, (route, request) => fixture.respond({
    fulfill: (options) => {
      const response = JSON.parse(options.body)
      response.data.contact.languagePolicy = contactPolicy
      return route.fulfill({ ...options, body: JSON.stringify(response) })
    },
  }, request))
  await context.route(`**/api/comms/contacts/${fixture.ids.contact}/language-policy`, (route, request) => {
    contactWrites.push(request.postDataJSON())
    contactPolicy = { ...request.postDataJSON(), revision: contactPolicy.revision + 1 }
    return json(route, contactPolicy)
  })
  return { contactWrites, context, errors, fixture, page, preferenceWrites,
    setContactPolicy: (next) => { contactPolicy = next },
  }
}

const assertPage = async (page) => {
  assert.deepEqual(await page.evaluate(() => ({
    horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
    rawTranslationKey: document.body.innerText.includes('translation.'),
  })), { horizontalOverflow: false, rawTranslationKey: false })
}

try {
  await warmAdmin(browser, '/comms/translation-settings')
  for (const [width, height] of viewports) {
    for (const locale of locales) {
      const { context, errors, page } = await createTranslationPage(width, height, locale)
      try {
        await page.goto(`${adminUrl}/comms/translation-settings`, { waitUntil: 'domcontentloaded' })
        await page.locator('h1').waitFor()
        const model = page.locator('select').last()
        await model.waitFor()
        assert.equal(await model.inputValue(), JSON.stringify(['openai', 'gpt-6-luna']))
        await assertPage(page)
        await page.screenshot({ path: join(shots, `settings-${locale}-${width}.png`), fullPage: true })
        process.stdout.write(`PASS settings ${locale} ${width}px\n`)
      } catch (error) {
        await page.screenshot({ path: join(shots, `settings-failed-${locale}-${width}.png`), fullPage: true })
        process.stderr.write(`${(await page.locator('body').innerText()).slice(0, 5_000)}\n`)
        process.stderr.write(`${errors.join('\n')}\n`)
        throw error
      } finally {
        await context.close()
      }
    }
  }

  for (const [width, height] of viewports) {
    const { context, errors, fixture, page } = await createTranslationPage(width, height)
    try {
      const url = `${adminUrl}/comms/conversations/${fixture.ids.conversation}`
      await page.goto(url, { waitUntil: 'domcontentloaded' })
      await page.getByText(inboundClientMessage, { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Translate this conversation' }).click()
      await page.getByText(inboundOperatorTranslation, { exact: true }).first().waitFor()
      await page.getByText('Customer wrote in Vietnamese', { exact: true }).first().waitFor()
      const inboundAlternate = page.locator('.comms-bubble-alternate').filter({ hasText: inboundClientMessage })
      const inboundAlternateBody = inboundAlternate.locator('.comms-bubble-alternate-body')
      assert.equal(await inboundAlternateBody.locator('.comms-bubble-language-flag').innerText(), '🇻🇳')
      assert.equal((await inboundAlternateBody.textContent())?.replace('🇻🇳', '').trim(), inboundClientMessage)

      const reply = page.getByRole('textbox', { name: 'Reply' })
      await reply.fill(operatorReply)
      await page.getByRole('button', { name: 'Translate reply', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      await dialog.getByRole('button', { name: 'Translate reply', exact: true }).click()
      const translated = dialog.getByRole('textbox', { name: 'Translated reply' })
      await translated.fill(clientReply)
      await page.getByRole('button', { name: 'Send translated reply', exact: true }).click()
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
      const replyCall = fixture.calls.find((call) => call.method === 'POST'
        && call.pathname.endsWith('/replies'))
      const replyBody = JSON.parse(replyCall.body)
      assert.equal(replyBody.body, clientReply)
      assert.deepEqual(replyBody.translationSource, {
        body: operatorReply,
        sourceLanguage: 'en',
        targetLanguage: 'vi',
      })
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
      await page.screenshot({ path: join(shots, `conversation-failed-${width}.png`), fullPage: true })
      process.stderr.write(`${(await page.locator('body').innerText()).slice(0, 5_000)}\n`)
      process.stderr.write(`${errors.join('\n')}\n`)
      throw error
    } finally {
      await context.close()
    }
  }

  for (const [width, height] of viewports) {
    const { contactWrites, context, fixture, page, setContactPolicy } = await createTranslationPage(width, height)
    try {
      await page.goto(`${adminUrl}/comms/customers/${fixture.ids.contact}`, { waitUntil: 'domcontentloaded' })
      await page.getByText('Translation-assisted handling', { exact: true }).waitFor()
      await page.getByText('Shared language required', { exact: true }).waitFor()
      await page.getByRole('radio', { name: /Shared language required/ }).check()
      await page.getByRole('button', { name: 'Save client languages' }).click()
      await page.getByText('Saved', { exact: true }).waitFor()
      assert.equal(contactWrites.at(-1).handling, 'shared_language_required')
      await assertPage(page)
      await page.screenshot({ path: join(shots, `client-policy-${width}.png`), fullPage: true })
      await page.getByRole('radio', { name: /Translation-assisted handling/ }).check()
      setContactPolicy({ languages: ['en'], preferredLanguage: 'en',
        handling: 'shared_language_required', revision: 3 })
      await page.getByText('This client’s language settings changed.').waitFor({ timeout: 15_000 })
      assert.equal(await page.getByRole('radio', { name: /Translation-assisted handling/ }).isChecked(), true,
        'A live update must not erase the unsaved draft')
      await page.getByRole('button', { name: 'Keep my edits' }).scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(shots, `client-policy-changed-${width}.png`), fullPage: true })
      await page.getByRole('button', { name: 'Keep my edits' }).click()
      await page.getByRole('button', { name: 'Save client languages' }).click()
      assert.equal(contactWrites.at(-1).revision, 3)
      assert.equal(contactWrites.at(-1).handling, 'translation_allowed')
      process.stdout.write(`PASS client language policy ${width}px\n`)
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
  await admin.stop()
}
