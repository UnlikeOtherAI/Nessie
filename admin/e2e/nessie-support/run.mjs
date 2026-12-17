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
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { startCardModel } from '../chat-surface/card-conversation-model.mjs'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { call } from '../navigation/lib/seed.mjs'
import {
  assertFreshServersAvailable, readBootstrapToken, startAdmin, startApi, stopProcess,
} from '../navigation/lib/servers.mjs'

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

const post = (path, token, body) => call(path, { token, method: 'POST', body })

async function waitFor(label, read, timeoutMs = 120_000) {
  const end = Date.now() + timeoutMs
  do {
    const result = await read()
    if (result) return result
    await delay(250)
  } while (Date.now() < end)
  throw new Error('Timed out waiting for ' + label)
}

// The owner bootstraps a local organisation, adds Jana, and makes a second team
// to stand for UnlikeOtherAI's support team.
async function seedPeople(api) {
  const bootstrapToken = readBootstrapToken(api)
  assert.ok(bootstrapToken, 'expected a fresh local bootstrap')
  const petra = { email: 'petra@example.test', password: randomUUID() }
  const { token } = await post('/api/auth/bootstrap', null, { bootstrapToken, displayName: 'Petra Dvořák', ...petra })
  const jana = { email: 'jana@example.test', password: randomUUID() }
  await post('/api/v1/identity/users', token, { ...jana, displayName: 'Jana Novak', role: 'member' })
  const [home] = await call('/api/v1/identity/teams', { token })
  const support = await post('/api/v1/identity/teams', token, { name: 'Nessie Support', organizationWide: true })
  const { context } = await call('/api/auth/me', { token })
  return { petra, jana, home, support, organizationId: context.organizationId }
}

async function signIn(person, team, organizationId) {
  const { token } = await post('/api/auth/session', null, person)
  const switched = await post('/api/auth/switch-context', token, {
    organizationId, projectId: team.projectId, teamId: team.id,
  })
  return switched.token
}

const card = (page) => page.locator('[data-testid="agent-card"]').last()
const composer = (page) => page.locator('form.admin-compose:visible [contenteditable="true"]').last()

async function sendMessage(page, text) {
  const editor = composer(page)
  await editor.waitFor({ timeout: 60_000 })
  await editor.click()
  await editor.pressSequentially(text)
  assert.ok((await editor.innerText()).includes(text), 'the composer holds the complaint')
  await editor.press('Enter')
}

async function shot(page, name) {
  await mkdir(SCREENSHOTS, { recursive: true })
  await page.screenshot({ path: resolve(SCREENSHOTS, name + '.png') })
}

async function exercise(prisma, model, browser, seed) {
  const jana = await signIn(seed.jana, seed.home, seed.organizationId)
  const petra = await signIn(seed.petra, seed.support, seed.organizationId)
  await post('/api/v1/messaging/personal-assistant/bootstrap', jana, {}).catch(error => {
    if (!error.message.includes('AGENT_AVATAR_GENERATION_UNAVAILABLE')) throw error
  })
  const assistant = await call('/api/v1/messaging/personal-assistant', { token: jana })
  const chat = `/channels/${assistant.channel.id}/threads/${assistant.thread.id}`
  const janaView = await openViewportContext(browser, { name: 'desktop', token: jana })
  const petraView = await openViewportContext(browser, { name: 'desktop', token: petra })
  const { page: janaPage, errors: janaErrors } = await janaView.newPage()
  const { page: petraPage, errors: petraErrors } = await petraView.newPage()
  const goto = (page, path) => page.goto(ADMIN_URL + path, { waitUntil: 'domcontentloaded' })

  // 1. The complaint, the offer, and the agent's own fix beside it.
  model.begin('offer', () => [
    { toolCalls: [{ toolName: 'nessie_report_offer', arguments: { report: DRAFT }, toolCallId: 'offer' }] },
    { text: APOLOGY },
  ])
  await goto(janaPage, chat)
  await sendMessage(janaPage, COMPLAINT)
  await janaPage.getByText(QUESTION).waitFor({ timeout: 180_000 })
  await janaPage.getByText(APOLOGY).waitFor({ timeout: 120_000 })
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
    where: { streams: { some: { endpoint: { provider: 'nessie', teamId: seed.support.id } } } },
  }))
  await goto(petraPage, `/comms/conversations/${conversation.id}/client`)
  await petraPage.getByText(DRAFT + ADDED).first().waitFor({ timeout: 60_000 })
  await petraPage.getByText('Jana Novak').first().waitFor()
  await shot(petraPage, '04-support-inbox')

  // 5. Petra replies from the Inbox, as any support-team member may.
  const reply = petraPage.getByRole('textbox', { name: 'Reply' })
  await reply.click()
  await reply.fill(REPLY)
  await petraPage.getByRole('button', { name: 'Send', exact: true }).click()
  await waitFor('the reply to reach Jana', async () =>
    (await prisma.feedback.findUniqueOrThrow({ where: { id: feedback.id } })).repliedAt)
  await shot(petraPage, '05-support-replied')

  // 6. Jana: the card says they replied, and the Nessie Support DM holds the answer.
  await goto(janaPage, chat)
  await janaPage.getByText('They replied').waitFor({ timeout: 60_000 })
  await shot(janaPage, '06-card-replied')
  await janaPage.getByRole('button', { name: 'Read the reply' }).click()
  await janaPage.getByText(REPLY).waitFor({ timeout: 60_000 })
  assert.ok(janaPage.url().includes(`/channels/${feedback.supportChannelId}`), 'Read the reply opens the support DM')
  await janaPage.getByText(DRAFT + ADDED).first().waitFor()
  await shot(janaPage, '07-support-dm')

  // 7. Writing back in the direct message reaches the same Inbox conversation; no agent runs there.
  const supportThread = await prisma.thread.findFirstOrThrow({ where: { channelId: feedback.supportChannelId } })
  if (!(await composer(janaPage).isVisible())) {
    await goto(janaPage, `/channels/${feedback.supportChannelId}/threads/${supportThread.id}`)
  }
  await sendMessage(janaPage, FOLLOW_UP)
  await waitFor('the follow-up in the support Inbox', () => prisma.commsMessage.findFirst({
    where: { conversationId: conversation.id, body: FOLLOW_UP },
  }))
  assert.equal(await prisma.run.count({ where: { threadId: supportThread.id } }), 0, 'Nessie Support never runs an agent')
  await goto(petraPage, `/comms/conversations/${conversation.id}`)
  await petraPage.getByText(FOLLOW_UP).waitFor({ timeout: 60_000 })
  await shot(petraPage, '08-support-follow-up')

  // 8. A second offer she declines files nothing and never wakes the agent.
  model.begin('decline', () => [
    { toolCalls: [{ toolName: 'nessie_report_offer', arguments: { report: SECOND_DRAFT }, toolCallId: 'offer-2' }] },
    { text: SECOND_REPLY },
  ])
  await goto(janaPage, chat)
  await sendMessage(janaPage, GRUMBLE)
  await janaPage.getByText(SECOND_REPLY).waitFor({ timeout: 180_000 })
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

const database = new URL(process.env.DATABASE_URL || 'about:blank')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname)
  && /^\/nessie_support_[a-z0-9_]+$/.test(database.pathname), 'use a dedicated loopback nessie_support_* database')
// The servers inherit this driver's environment: pass the OS runtime, this
// database and the browser, never the operator's provider, vault or deployment settings.
const runtimeKeys = new Set([
  'DATABASE_URL', 'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'HOME', 'USERPROFILE',
  'APPDATA', 'LOCALAPPDATA', 'TMP', 'TEMP', 'TMPDIR', 'LANG', 'LC_ALL', 'TZ', 'PRISMA_QUERY_ENGINE_LIBRARY',
  'CHROMIUM_PATH', 'NESSIE_SUPPORT_SCREENSHOTS',
])
for (const key of Object.keys(process.env)) {
  if (!runtimeKeys.has(key.toUpperCase()) && !key.startsWith('NAV_E2E_')) delete process.env[key]
}
const prisma = new PrismaClient()
let api, admin, model, storage, browser
try {
  assert.equal(await prisma.user.count(), 0, 'use a freshly migrated unbootstrapped database')
  await assertFreshServersAvailable()
  model = await startCardModel()
  storage = await mkdtemp(join(tmpdir(), 'nessie-support-'))
  Object.assign(process.env, { NESSIE_API_HOST: '127.0.0.1', NESSIE_DB_POOL_MAX: '5', NESSIE_MODEL_BASE_URL: model.url + '/v1',
    NESSIE_MODEL_NAME: 'mock-model', NESSIE_EMBEDDING_BASE_URL: model.url + '/v1', NESSIE_STORAGE_LOCAL_PATH: storage,
    NESSIE_AUTH_SECRET: randomUUID(), NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION: 'support-fixture',
    NESSIE_ENCRYPTION_KEY_RING: JSON.stringify({ 'support-fixture': randomUUID() }) })
  api = await startApi({ reuseExisting: false, readyTimeoutMs: 420_000 })
  const seed = await seedPeople(api)
  // The support team is configuration the API reads from its environment.
  await stopProcess(api)
  process.env.NESSIE_SUPPORT_TEAM_ID = seed.support.id
  api = await startApi({ reuseExisting: false, readyTimeoutMs: 420_000 })
  admin = await startAdmin({ reuseExisting: false, readyTimeoutMs: 420_000 })
  assert.equal((await fetch(API_URL + '/api/health')).status, 200)
  browser = await launchBrowser()
  await exercise(prisma, model, browser, seed)
  console.log('Nessie Support passed: offer, edited send, support Inbox, reply, support DM and a declined offer. '
    + 'Screenshots: ' + SCREENSHOTS)
} finally {
  await browser?.close()
  await stopProcess(admin)
  await stopProcess(api)
  await model?.close()
  await prisma.$disconnect()
  if (storage) await rm(storage, { recursive: true, force: true })
}
