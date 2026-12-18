// From the repo root, with an exclusive, freshly migrated loopback DATABASE_URL
// whose database name begins nessie_support_, and a Chromium (CHROMIUM_PATH):
//   node admin/e2e/nessie-support/run.mjs
// Requires the installed workspace, generated Prisma client and built packages.
//
// The Nessie Support loop as the two people in it see it
// (docs/standards/nessie-support.md): Jana complains to her assistant, which
// offers a report; she edits the draft and sends it; the support team's Inbox
// shows who she is; a support person replies; Jana reads the reply in her
// Nessie Support direct message. A second complaint she declines files nothing.
// A scripted model stands in for inference, so this proves the surfaces and the
// plumbing, never a real model's judgement of what deserves a report.
// Screenshots go to e2e/screenshots/nessie-support, or NESSIE_SUPPORT_SCREENSHOTS.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { startCardModel } from '../chat-surface/card-conversation-model.mjs'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { isolateEnvironment, personalAssistant, signIn, startSupportStack, waitFor } from './stack.mjs'

const COMPLAINT = 'Nessie lost the changes I made to the Q3 price list again. I had to redo all of it by hand.'
const APOLOGY = 'I am sorry. I put your price list back from this morning’s version, so your changes are there again.'
const DRAFT = 'Changes Jana made to the Q3 price list were lost twice. She had to redo them by hand.'
const ADDED = ' It happened twice this morning.'
const REPLY = 'Thank you, Jana. We found the bug that dropped your changes and are fixing it today.'
const FOLLOW_UP = 'Thanks! It is the Q3 price list in the Finance space, if that helps.'
const GRUMBLE = 'The export to Excel failed again.'
const SECOND_DRAFT = 'Excel export failed for Jana.'
const SECOND_REPLY = 'I tried the export again and it worked this time.'
const QUESTION = 'Would you like me to report this to the Nessie team for fixing?'
const SCREENSHOTS = process.env.NESSIE_SUPPORT_SCREENSHOTS?.trim()
  || resolve(REPO_ROOT, 'e2e', 'screenshots', 'nessie-support')

const card = (page) => page.locator('[data-testid="agent-card"]').last()
const composer = (page) => page.locator('form.admin-compose:visible [contenteditable="true"]').last()

// Vite's dev server finds dependencies as screens first render and reloads the
// page to use them, which drops whatever was half done. `settled` waits until a
// page has gone eight seconds without loading again.
const loads = new WeakMap()
function watchLoads(page) {
  loads.set(page, 0)
  page.on('load', () => loads.set(page, loads.get(page) + 1))
}
async function settled(page) {
  for (;;) {
    const before = loads.get(page)
    await delay(8_000)
    if (loads.get(page) === before) return
  }
}

// Sent means the thread holds the message and, once the page has settled, the
// composer is free again. A reload while sending, even one landing after the
// API has the message, leaves the attempt in the composer behind its retry
// button, as it would for a person; retry resends under the same client id,
// which the API answers with the message it already has. A reload while
// typing loses the text, so it is typed again.
const RETRY = 'Retry sending this message'
async function typeAndSend(page, text) {
  const editor = composer(page)
  await editor.waitFor({ timeout: 60_000 })
  await editor.click()
  await editor.press('ControlOrMeta+A')
  await editor.press('Backspace')
  await editor.pressSequentially(text)
  if (!(await editor.innerText()).includes(text)) return false
  await editor.press('Enter')
  return true
}
async function sendMessage(page, prisma, threadId, text) {
  const sent = () => prisma.message.count({ where: { content: text, role: 'user', threadId } })
  const before = await sent()
  const retry = page.getByRole('button', { name: RETRY })
  let typedAt = 0
  const unresolved = () => retry.isVisible().catch(() => false)
  for (const deadline = Date.now() + 180_000; Date.now() < deadline; await delay(1_000)) {
    if (await unresolved()) await retry.click().catch(() => {})
    else if (await sent() > before) {
      await settled(page)
      if (!(await unresolved())) return
    } else if (Date.now() - typedAt > 30_000) {
      typedAt = await typeAndSend(page, text).catch(() => false) ? Date.now() : 0
    }
  }
  throw new Error('the composer would not send: ' + text)
}

async function shot(page, name) {
  await mkdir(SCREENSHOTS, { recursive: true })
  await page.screenshot({ path: resolve(SCREENSHOTS, name + '.png') })
}

async function exercise(prisma, model, browser, seed) {
  const jana = await signIn(seed.jana, seed.home, seed.organizationId)
  const petra = await signIn(seed.petra, seed.support, seed.organizationId)
  const assistant = await personalAssistant(jana)
  const chat = `/channels/${assistant.channel.id}/threads/${assistant.thread.id}`
  const janaView = await openViewportContext(browser, { name: 'desktop', token: jana })
  const petraView = await openViewportContext(browser, { name: 'desktop', token: petra })
  const { page: janaPage, errors: janaErrors } = await janaView.newPage()
  const { page: petraPage, errors: petraErrors } = await petraView.newPage()
  const goto = (page, path) => page.goto(ADMIN_URL + path, { waitUntil: 'domcontentloaded' })
  watchLoads(janaPage)
  watchLoads(petraPage)
  // Warm both people's screens before anything counts.
  await Promise.all([goto(janaPage, chat).then(() => settled(janaPage)),
    goto(petraPage, '/comms/inbox').then(() => settled(petraPage))])

  // 1. The complaint, the offer, and the agent's own fix beside it.
  model.begin('offer', () => [
    { toolCalls: [{ toolName: 'nessie_report_offer', arguments: { report: DRAFT }, toolCallId: 'offer' }] },
    { text: APOLOGY },
  ])
  await goto(janaPage, chat)
  await sendMessage(janaPage, prisma, assistant.thread.id, COMPLAINT)
  await card(janaPage).getByRole('heading', { name: QUESTION }).waitFor({ timeout: 180_000 })
  await janaPage.getByText(APOLOGY).first().waitFor({ timeout: 120_000 })
  await settled(janaPage)
  const offered = await prisma.agentCard.findFirstOrThrow({ where: { threadId: assistant.thread.id },
    orderBy: { createdAt: 'desc' } })
  const offerMessage = await prisma.message.findUniqueOrThrow({ where: { id: offered.messageId } })
  assert.ok(!JSON.stringify(offerMessage).includes(DRAFT), 'the draft never sits on the chat message')
  await shot(janaPage, '01-offer')

  // 2. Yes opens the agent's draft, which Jana edits.
  await card(janaPage).getByRole('button', { name: 'Yes, report it' }).click()
  const draft = janaPage.locator('textarea.agent-card-textarea')
  await draft.waitFor()
  assert.equal(await draft.inputValue(), DRAFT)
  await draft.click()
  await draft.press('End')
  await draft.pressSequentially(ADDED)
  await shot(janaPage, '02-draft')

  // 3. Send files it with Nessie Support; the card says where the answer will come.
  await card(janaPage).getByRole('button', { name: 'Send', exact: true }).click()
  await janaPage.getByText('Reported to Nessie Support').waitFor()
  await janaPage.getByText('They will reply as soon as possible, in your direct messages.').waitFor()
  const feedback = await prisma.feedback.findFirstOrThrow({ where: { cardId: offered.id } })
  assert.equal(feedback.body, DRAFT + ADDED)
  assert.equal(feedback.source, 'agent')
  await shot(janaPage, '03-sent')

  // 4. The support team's Inbox: the report, and who sent it from which team.
  const conversation = await waitFor('the report in the support Inbox', () => prisma.commsConversation.findFirst({
    where: { streams: { some: { stream: { endpoint: { provider: 'nessie', teamId: seed.support.id } } } } },
  }))
  const conversationPath = `/comms/conversations/${conversation.id}`
  await goto(petraPage, conversationPath)
  await settled(petraPage)
  await petraPage.getByText(DRAFT + ADDED).first().waitFor({ timeout: 60_000 })
  await shot(petraPage, '04-support-inbox')
  // Who sent it, from which team: the customer details the reader opens.
  await petraPage.getByRole('button', { name: 'Customer details' }).click()
  await petraPage.getByText('Jana Novak').first().waitFor({ timeout: 60_000 })
  const facts = petraPage.getByTestId('nessie-support-reporter')
  await facts.getByText(seed.home.name, { exact: true }).waitFor()
  // Jana is listed by her email and her device in plain words, never an internal key or a user agent.
  await petraPage.getByText('jana@example.test', { exact: true }).first().waitFor({ timeout: 60_000 })
  assert.equal(await petraPage.getByText(/^user:|^nessie:/).count(), 0)
  assert.doesNotMatch(await facts.innerText(), /Mozilla/)
  await shot(petraPage, '04b-support-reporter')

  // 5. Petra replies from the Inbox, as any support-team member may.
  if (!(await petraPage.getByRole('textbox', { name: 'Reply' }).isVisible())) await goto(petraPage, conversationPath)
  const reply = petraPage.getByRole('textbox', { name: 'Reply' })
  await reply.click()
  await reply.fill(REPLY)
  await petraPage.getByRole('button', { name: 'Send', exact: true }).click()
  await waitFor('the reply to reach Jana', async () =>
    (await prisma.feedback.findUniqueOrThrow({ where: { id: feedback.id } })).repliedAt)
  // Sent, as Petra's Inbox shows it: the answer in the thread and an empty composer.
  await petraPage.getByText(REPLY).first().waitFor({ timeout: 60_000 })
  await waitFor('the composer to clear', async () => (await reply.inputValue()) === '' || null, 60_000)
  await petraPage.getByText('From Nessie Support → Jana Novak').waitFor()
  await settled(petraPage)
  await shot(petraPage, '05-support-replied')

  // 6. Jana: the card says they replied, and the Nessie Support DM holds the answer.
  await goto(janaPage, chat)
  await janaPage.getByText('They replied').waitFor({ timeout: 60_000 })
  await shot(janaPage, '06-card-replied')
  await janaPage.getByRole('button', { name: 'Read the reply' }).click()
  await settled(janaPage)
  await janaPage.getByText(REPLY).first().waitFor({ timeout: 60_000 })
  assert.ok(janaPage.url().includes(`/channels/${feedback.supportChannelId}`), 'Read the reply opens the support DM')
  await janaPage.getByText(DRAFT + ADDED).first().waitFor()
  await shot(janaPage, '07-support-dm')

  // 7. Writing back in the direct message reaches the same Inbox conversation; no agent runs there.
  const supportThread = await prisma.thread.findFirstOrThrow({ where: { channelId: feedback.supportChannelId } })
  if (!(await composer(janaPage).isVisible())) {
    await goto(janaPage, `/channels/${feedback.supportChannelId}/threads/${supportThread.id}`)
  }
  await sendMessage(janaPage, prisma, supportThread.id, FOLLOW_UP)
  await waitFor('the follow-up in the support Inbox', () => prisma.commsMessage.findFirst({
    where: { conversationId: conversation.id, body: FOLLOW_UP },
  }))
  assert.equal(await prisma.run.count({ where: { threadId: supportThread.id } }), 0, 'Nessie Support never runs an agent')
  await goto(petraPage, `/comms/conversations/${conversation.id}`)
  await petraPage.getByText(FOLLOW_UP).first().waitFor({ timeout: 60_000 })
  await shot(petraPage, '08-support-follow-up')

  // 8. A second offer she declines files nothing and never wakes the agent.
  model.begin('decline', () => [
    { toolCalls: [{ toolName: 'nessie_report_offer', arguments: { report: SECOND_DRAFT }, toolCallId: 'offer-2' }] },
    { text: SECOND_REPLY },
  ])
  await goto(janaPage, chat)
  await sendMessage(janaPage, prisma, assistant.thread.id, GRUMBLE)
  await janaPage.getByText(SECOND_REPLY).first().waitFor({ timeout: 180_000 })
  const runs = () => prisma.run.count({ where: { threadId: assistant.thread.id } })
  const runsBefore = await runs()
  await card(janaPage).getByRole('button', { name: 'Not now' }).click()
  await janaPage.getByText(/^Not reported\./).waitFor()
  await delay(2_000)
  assert.equal(await runs(), runsBefore, 'declining never wakes the agent')
  assert.equal(await prisma.feedback.count(), 1, 'declining files nothing')
  assert.equal(await prisma.commsMessage.count({ where: { conversationId: conversation.id, body: { contains: SECOND_DRAFT } } }), 0)
  await shot(janaPage, '09-declined')

  assert.deepEqual(janaErrors, [], 'Jana’s page raised no errors')
  assert.deepEqual(petraErrors, [], 'Petra’s page raised no errors')
  await janaView.close()
  await petraView.close()
}

isolateEnvironment(['CHROMIUM_PATH', 'NESSIE_SUPPORT_SCREENSHOTS'])
const prisma = new PrismaClient()
let stack, admin, model, browser
try {
  model = await startCardModel()
  stack = await startSupportStack(prisma, { NESSIE_MODEL_BASE_URL: model.url + '/v1', NESSIE_MODEL_NAME: 'mock-model',
    NESSIE_EMBEDDING_BASE_URL: model.url + '/v1' })
  admin = await startAdmin({ reuseExisting: false, readyTimeoutMs: 420_000 })
  assert.equal((await fetch(API_URL + '/api/health')).status, 200)
  browser = await launchBrowser()
  await exercise(prisma, model, browser, stack.seed)
  console.log('Nessie Support passed: offer, edited send, support Inbox, reply, support DM, a follow-up and a declined '
    + 'offer. Screenshots: ' + SCREENSHOTS)
} finally {
  await browser?.close()
  await stopProcess(admin)
  await stack?.stop()
  await model?.close()
  await prisma.$disconnect()
}
