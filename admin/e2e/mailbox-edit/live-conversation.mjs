#!/usr/bin/env node
// Opt-in, never in CI: a running model answers, and nothing here scripts it.
//
//   DATABASE_URL=postgresql://…@127.0.0.1:…/mail_conversation_<name> \
//   MAIL_CONVERSATION_MODEL_URL=http://127.0.0.1:18080/v1 MAIL_CONVERSATION_MODEL=<id> \
//     node admin/e2e/mailbox-edit/live-conversation.mjs        (from the repo root)
//
// The journey a customer reported: an address they connected for Clients, and a
// Personal Assistant that could not have it as their private mailbox. The real
// API with its embedded worker, the admin, a freshly migrated database and an
// OpenAI-compatible model on loopback. The person asks the assistant which
// accounts it can work with, asks to connect the address, takes it on the
// Connect email dialog the assistant offers, and asks again. They then ask it to
// rename another Clients channel, which only the assistant's tools over the rest
// of Clients can do, and approve that change on the card it waits on.
//
// One thing is a fixture and the report says so: the mailbox. Its address is
// under `example.test`, its password is never opened and no mail server is
// dialled, which taking a Clients-only address does not need.
//
// Needs the installed workspace, the generated Prisma client, the built
// embedded worker, and a Chromium (`CHROMIUM_PATH`, or playwright-core's own).
// Writes `transcript.json` and screenshots to MAIL_CONVERSATION_ARTIFACTS.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'

import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { call, seedTeam } from '../navigation/lib/seed.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]']
const ARTIFACTS = resolve(process.env.MAIL_CONVERSATION_ARTIFACTS
  ?? join(REPO_ROOT, 'e2e', 'screenshots', 'mail-conversation'))
/** A local model on a busy machine; a turn is several model calls. */
const TURN_TIMEOUT_MS = 12 * 60_000
const SETTLED = ['completed', 'failed', 'cancelled', 'waiting_input', 'waiting_approval']

const checks = []
const check = (passed, message) => {
  checks.push({ message, passed: Boolean(passed) })
  console.log(`  ${passed ? '✔' : '✖'} ${message}`)
}

const until = async (label, read, timeoutMs = 120_000) => {
  const end = Date.now() + timeoutMs
  do {
    const result = await read()
    if (result) return result
    await delay(500)
  } while (Date.now() < end)
  throw new Error(`Timed out waiting for ${label}`)
}

const shot = async (page, name) => {
  await mkdir(ARTIFACTS, { recursive: true })
  await page.screenshot({ path: join(ARTIFACTS, `${name}.png`) })
}

/** An address a member connected for Clients before Personal existed, as that flow stored it. */
const seedClientsAddress = async (prisma, { organizationId, teamId, userId }) => {
  const address = `sales-${randomUUID().slice(0, 8)}@example.test`
  const mailbox = await prisma.mailboxConnection.create({ data: {
    address, clientsOnly: true, createdByUserId: userId, imapHost: 'imap.example.test', imapPort: 993, label: 'Sales',
    organizationId, smtpHost: 'smtp.example.test', smtpPort: 465, smtpSecurity: 'tls', teamId, username: address,
    // Never opened: taking the address copies the sealed bytes and dials nothing.
    credential: { create: { secretCiphertext: 'fixture-sealed-password' } },
  } })
  const channel = await prisma.commsEndpoint.create({ data: {
    address, externalAccountId: address, grantRequired: true, label: 'Sales', mailboxConnectionId: mailbox.id,
    organizationId, provider: 'email', teamId,
    grants: { create: { grantedByUserId: userId, role: 'manager', userId } },
  } })
  return { address, channelId: channel.id, mailboxId: mailbox.id }
}

/** The composer of the conversation on screen, ignoring any retained layer beneath. */
const composer = (page) => page.locator('form.admin-compose:visible [contenteditable="true"]').last()

/** Type a message as a person does, send it, and wait for the assistant's run on it to settle. */
const say = async (page, prisma, channelId, text) => {
  console.log(`\n> ${text}`)
  const editor = composer(page)
  for (let attempt = 0; ; attempt += 1) {
    await editor.waitFor({ timeout: 120_000 })
    await editor.click()
    await page.keyboard.type(text)
    if ((await editor.innerText()).trim() === text) break
    // A re-render while typing drops what was typed; clear and type again.
    assert.ok(attempt < 3, 'the composer kept dropping the typed message')
    await page.keyboard.press('Control+A')
    await page.keyboard.press('Delete')
  }
  await page.keyboard.press('Enter')
  const message = await until('the message to be saved', () => prisma.message.findFirst({
    orderBy: { createdAt: 'desc' }, where: { content: text, role: 'user', thread: { channelId } },
  }))
  const admitted = await until('the run to be admitted', () => prisma.run.findFirst({
    where: { triggerMessageId: message.id } }))
  const run = await until('the run to settle', async () => {
    const row = await prisma.run.findUniqueOrThrow({ where: { id: admitted.id }, select: { id: true, status: true } })
    return SETTLED.includes(row.status) && row
  }, TURN_TIMEOUT_MS)
  // The reply is written a moment before the run row settles; the page paints it a moment after.
  await delay(3_000)
  const turn = { prompt: text, runId: run.id, since: message.createdAt, status: run.status,
    threadId: message.threadId }
  return { ...turn, ...await outcome(prisma, turn) }
}

/** What a turn has left so far: every tool call and reply since its message, whichever run made them. */
const outcome = async (prisma, turn) => {
  const runs = await prisma.run.findMany({
    select: { id: true }, where: { createdAt: { gte: turn.since }, threadId: turn.threadId } })
  const tools = await prisma.toolCall.findMany({
    orderBy: { startedAt: 'asc' }, select: { outputPreview: true, success: true, toolName: true },
    where: { runId: { in: [turn.runId, ...runs.map((run) => run.id)] } },
  })
  const replies = (await prisma.message.findMany({
    orderBy: { createdAt: 'asc' }, select: { content: true },
    where: { createdAt: { gt: turn.since }, role: 'assistant', threadId: turn.threadId },
  })).map((row) => row.content)
  const used = tools.map((tool) => `${tool.toolName}${tool.success ? '' : ' (failed)'}`).join(', ')
  console.log(`  run ${turn.status}; tools: ${used || 'none'}`)
  for (const reply of replies) console.log(`< ${reply}`)
  return { replies, tools }
}

/** A Clients channel with no mailbox behind it, so only the tools over the rest of Clients can rename it. */
const seedPlainChannel = (prisma, { organizationId, teamId, userId }) => {
  const address = `desk-${randomUUID().slice(0, 8)}@example.test`
  return prisma.commsEndpoint.create({ data: {
    address, externalAccountId: address, grantRequired: true, label: 'Support desk', organizationId,
    provider: 'email', status: 'active', teamId,
    grants: { create: { grantedByUserId: userId, role: 'manager', userId } },
  } })
}

/** Ask for a change in the rest of Clients, approve it on the card it waits on, and see it made. */
const renameThroughTheAssistant = async ({ assistant, page, prisma, scope, turns }) => {
  const desk = await seedPlainChannel(prisma, scope)
  const label = async () => (await prisma.commsEndpoint.findUniqueOrThrow({
    select: { label: true }, where: { id: desk.id } })).label
  const turn = await say(page, prisma, assistant.channel.id,
    'In Clients there is a channel called Support desk. Please rename it to Front desk.')
  turns.push(turn)
  check(turn.tools.some((tool) => tool.toolName === 'clients_workspace_read' && tool.success),
    'the assistant found the channel through its read across Clients')
  check(turn.status === 'waiting_approval', `the change waits for the person’s approval (${turn.status})`)
  check(await label() === 'Support desk', 'nothing is renamed before the person approves')
  const approve = page.getByRole('button', { exact: true, name: 'Approve' }).last()
  const asked = await approve.waitFor({ timeout: 30_000 }).then(() => true, () => false)
  await shot(page, '6-change-waits-for-approval')
  check(asked, 'the approval is asked in the conversation')
  if (!asked) return
  await approve.click()
  const renamed = await until('the channel to be renamed', async () => await label() === 'Front desk',
    TURN_TIMEOUT_MS).catch(() => false)
  check(renamed, 'approving it renamed the channel')
  // The assistant's own words on what it did follow the change.
  await delay(20_000)
  Object.assign(turn, await outcome(prisma, turn))
  check(turn.tools.some((tool) => tool.toolName === 'clients_workspace_change' && tool.success),
    'through its change across Clients')
  await shot(page, '7-renamed')
}

/** The dialog the assistant's card opens: the address, then the offer to take it. */
const takeAsPrivateMailbox = async (page, address) => {
  const dialog = page.getByRole('dialog', { name: 'Connect email' })
  await dialog.waitFor({ timeout: 60_000 })
  const email = dialog.getByPlaceholder('name@company.com')
  if (await email.count() > 0 && (await email.inputValue()) !== address) await email.fill(address)
  const next = dialog.getByRole('button', { name: 'Continue' })
  if (await next.count() > 0) await next.click()
  const take = dialog.getByRole('button', { name: 'Use as my private mailbox' })
  await take.waitFor({ timeout: 60_000 })
  check(await dialog.getByLabel(/password/i).count() === 0, 'the dialog asks for no password')
  await shot(page, '3-offered-as-private-mailbox')
  await take.click()
}

const exercise = async ({ browser, prisma, seed }) => {
  const me = await call('/api/auth/me', { token: seed.token })
  const scope = { organizationId: me.context.organizationId, teamId: seed.team.id, userId: me.user.id }
  await call('/api/v1/messaging/personal-assistant/bootstrap', { body: {}, method: 'POST', token: seed.token }).catch((error) => {
    if (!String(error.message).includes('AGENT_AVATAR_GENERATION_UNAVAILABLE')) throw error
  })
  const assistant = await call('/api/v1/messaging/personal-assistant', { token: seed.token })
  const clients = await seedClientsAddress(prisma, scope)
  const privateMailbox = () => prisma.mailboxConnection.findFirst({
    include: { agentAccess: { select: { agentId: true } } },
    where: { address: clients.address, ownerUserId: scope.userId, teamId: null },
  })

  const context = await openViewportContext(browser, { name: 'desktop', token: seed.token })
  const { errors, page } = await context.newPage()
  const open = async () => {
    await page.goto(`${ADMIN_URL}/channels/${assistant.channel.id}`, { waitUntil: 'domcontentloaded' })
    await composer(page).waitFor({ timeout: 180_000 })
  }
  const turns = []
  try {
    // A cold dev server reloads the page while it optimises dependencies; let it finish first.
    await open()
    await delay(20_000)
    await open()

    turns.push(await say(page, prisma, assistant.channel.id, 'Which of my email accounts can you work with?'))
    await shot(page, '1-accounts-before')
    check(turns[0].status === 'completed', `the first answer completed (${turns[0].status})`)
    check(turns[0].tools.some((tool) => tool.toolName === 'email_account_list' && tool.success),
      'the assistant read the email accounts before answering')
    check(await privateMailbox() === null, 'the Clients address is not a private mailbox yet')

    turns.push(await say(page, prisma, assistant.channel.id,
      `I connected ${clients.address} in Clients. I want it as my private email too, so you can work in it.`))
    const offered = page.getByRole('button', { name: 'Connect email' }).last()
    const cardShown = await offered.waitFor({ timeout: 30_000 }).then(() => true, () => false)
    await shot(page, '2-connect-email-offered')
    check(cardShown, 'the assistant offered Connect email in the conversation')
    if (cardShown) await offered.click()
    else {
      // The door every person has without the assistant, so the rest is still exercised.
      await page.goto(`${ADMIN_URL}/settings/accounts`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('button', { name: 'Connect email' }).click({ timeout: 120_000 })
    }
    await takeAsPrivateMailbox(page, clients.address)
    const taken = await until('the private mailbox to be written', privateMailbox, 60_000).catch(() => null)
    check(taken, 'taking it wrote a private mailbox of the person’s own')
    check(taken?.agentAccess.some((row) => row.agentId === assistant.agent.id),
      'its owner’s Personal Assistant starts allowed on it')
    const channel = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: clients.channelId } })
    check(channel.mailboxConnectionId === clients.mailboxId, 'the Clients channel still uses its own mailbox')
    await delay(2_000)
    await shot(page, '4-taken')

    await open()
    turns.push(await say(page, prisma, assistant.channel.id, 'Which of my email accounts can you work with now?'))
    await shot(page, '5-accounts-after')
    const last = turns.at(-1)
    check(last.status === 'completed', `the last answer completed (${last.status})`)
    check(last.tools.some((tool) => tool.toolName === 'email_account_list' && tool.success
      && tool.outputPreview?.includes(clients.address)), 'the assistant’s account read now returns the address')
    check(last.replies.some((reply) => reply.includes(clients.address)), 'and its answer names the address')

    await open()
    await renameThroughTheAssistant({ assistant, page, prisma, scope, turns })
    check(errors.length === 0, `no page errors${errors.length ? ` (${errors.join(' | ')})` : ''}`)
  } catch (error) {
    await shot(page, 'failure').catch(() => undefined)
    throw error
  } finally {
    await mkdir(ARTIFACTS, { recursive: true })
    await writeFile(join(ARTIFACTS, 'transcript.json'), `${JSON.stringify({
      address: clients.address, checks, model: process.env.NESSIE_MODEL_NAME, turns,
    }, null, 2)}\n`)
    await context.close()
  }
}

const database = new URL(process.env.DATABASE_URL || 'about:blank')
assert.ok(LOOPBACK.includes(database.hostname) && /^\/mail_conversation_[a-z0-9_]+$/.test(database.pathname),
  'use a dedicated loopback mail_conversation_* database')
const modelUrl = (process.env.MAIL_CONVERSATION_MODEL_URL ?? 'http://127.0.0.1:18080/v1').replace(/\/$/, '')
assert.ok(LOOPBACK.includes(new URL(modelUrl).hostname), 'this evaluation only contacts a model on this machine')
const modelName = process.env.MAIL_CONVERSATION_MODEL
  ?? (await (await fetch(`${modelUrl}/models`)).json()).data?.[0]?.id
assert.ok(modelName, 'the model endpoint lists no model; name one in MAIL_CONVERSATION_MODEL')
// startApi inherits this driver's environment. Pass the OS runtime, the browser and this database, and
// leave out the operator's provider, vault and deployment settings.
const kept = new Set(['DATABASE_URL', 'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'HOME', 'USERPROFILE',
  'APPDATA', 'LOCALAPPDATA', 'TMP', 'TEMP', 'TMPDIR', 'LANG', 'LC_ALL', 'TZ', 'PRISMA_QUERY_ENGINE_LIBRARY',
  'CHROMIUM_PATH', 'PLAYWRIGHT_BROWSERS_PATH', 'NAV_E2E_API_PORT', 'NAV_E2E_ADMIN_PORT', 'NAV_E2E_SERVER_LOGS'])
for (const key of Object.keys(process.env)) if (!kept.has(key.toUpperCase())) delete process.env[key]

const prisma = new PrismaClient()
let admin, api, browser, storage
try {
  assert.equal(await prisma.user.count(), 0, 'use a freshly migrated database nobody has signed in to')
  storage = await mkdtemp(join(tmpdir(), 'nessie-mail-conversation-'))
  Object.assign(process.env, {
    NESSIE_API_HOST: '127.0.0.1', NESSIE_AUTH_SECRET: randomUUID(), NESSIE_DB_POOL_MAX: '5',
    // No embedding model here; a failed embedding skips recall and stops no reply.
    NESSIE_EMBEDDING_BASE_URL: 'http://127.0.0.1:1/v1',
    NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION: 'mail-conversation',
    NESSIE_ENCRYPTION_KEY_RING: JSON.stringify({ 'mail-conversation': randomUUID() }),
    NESSIE_MODEL_BASE_URL: modelUrl, NESSIE_MODEL_NAME: modelName, NESSIE_STORAGE_LOCAL_PATH: storage,
  })
  console.log(`model ${modelName} at ${modelUrl}`)
  api = await startApi({ readyTimeoutMs: 420_000, reuseExisting: false })
  admin = await startAdmin({ readyTimeoutMs: 420_000, reuseExisting: false })
  browser = await launchBrowser()
  await exercise({ browser, prisma, seed: await seedTeam(api) })
} finally {
  await browser?.close()
  if (admin) await stopProcess(admin)
  if (api) await stopProcess(api)
  await prisma.$disconnect()
  if (storage) await rm(storage, { force: true, recursive: true })
}
const failed = checks.filter((entry) => !entry.passed)
if (failed.length > 0) {
  console.error(`\n${failed.length} check(s) failed. Transcript and screenshots in ${ARTIFACTS}`)
  process.exit(1)
}
console.log(`\nThe live conversation passed. Transcript and screenshots in ${ARTIFACTS}`)
