import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { PrismaClient } from '@prisma/client'
import { MODEL_TIER_PLAN_SETTING_KEY } from '@nessie/schemas'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, databaseUrl } from '../navigation/lib/config.mjs'
import { seedTeam } from '../navigation/lib/seed.mjs'
import { assertFreshServersAvailable, startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { call, eventually } from '../agent-store-real/http.mjs'
import { openPerson } from '../agent-store-real/walk.mjs'
import { submitMentionedRequest } from '../disclosure/fixture.mjs'
import { ASK, openModel, PUBS, REWRITE } from './model.mjs'
import { exerciseRichOutbox } from './rich.mjs'
import { fileURLToPath } from 'node:url'
import { walkSalesLifecycle } from './sales-lifecycle.mjs'

/**
 * Clients › Outbox on the real stack (docs/standards/clients-outbox.md): the
 * API with its embedded worker, the admin, a fresh database, a scripted
 * model and a local SMTP capture. A person asks an agent on the team's SMS
 * channel to prepare introductions; the agent's request card appears in the
 * room; the person reviews them in the Outbox, edits and sends one (this
 * deployment has no SMS provider, so the Outbox says it did not leave),
 * schedules one and watches the worker take it when its time comes, sends one
 * back with a note the agent rewrites, and skips and restores one. Pictures
 * are taken at 1280 and 390 px. Local and headless only, never in CI.
 *
 * Build @nessie/api and @nessie/worker before running against a fresh migrated database.
 * Run `pnpm --filter @nessie/admin test:e2e:outbox-real` from the workspace root.
 */

const prepareOnly = process.argv.includes('--prepare-only')
const lifecycleOnly = process.argv.includes('--lifecycle')
const SHOTS = resolve(process.env.OUTBOX_REAL_SHOTS_DIR ?? resolve(tmpdir(), `outbox-real-${Date.now()}`))
const smtpCapture = resolve(SHOTS, 'rich-email-smtp.json')
const url = databaseUrl()
if (!url) throw new Error('outbox-real requires DATABASE_URL: a fresh migrated throwaway database')
const prisma = new PrismaClient({ datasources: { db: { url } } })
assert.equal(await prisma.user.count(), 0, 'use a fresh database; this journey never deletes existing data')
await assertFreshServersAvailable()
await mkdir(SHOTS, { recursive: true })
const model = await openModel()
for (const name of ['UOA_BASE_URL', 'UOA_CLIENT_SECRET', 'UOA_CONFIG_JWT_KID', 'UOA_CONFIG_JWT_PRIVATE_KEY_B64',
  'UOA_CONFIG_URL', 'UOA_DOMAIN', 'LEDGER_PROXY_TOKEN', 'REMEMBER_API_KEY', 'REMEMBER_BASE_URL']) delete process.env[name]
Object.assign(process.env, {
  NESSIE_AUTH_SECRET: process.env.NESSIE_AUTH_SECRET ?? 'navigation-e2e-secret-navigation-e2e',
  NESSIE_MODE: 'local', OUTBOX_REAL_SMTP_CAPTURE: smtpCapture,
  NESSIE_ADMIN_PUBLIC_URL: ADMIN_URL, NESSIE_STORAGE_PROVIDER: 'filesystem',
  NESSIE_STORAGE_LOCAL_PATH: resolve(SHOTS, 'storage'),
  LEDGER_PUBLIC_URL: model.url, NESSIE_ADMIN_ORIGIN: ADMIN_URL,
  NESSIE_EMBEDDING_API_KEY: 'outbox-evaluation', NESSIE_EMBEDDING_BASE_URL: model.url,
  NESSIE_EMBEDDING_MODEL: 'outbox-embedding', NESSIE_EMBEDDING_PROVIDER: 'openai',
  NESSIE_MODEL_BASE_URL: model.url, NESSIE_MODEL_NAME: 'outbox-agent',
})

/** A change a person makes from the admin: Clients changes are refused from any other origin. */
const change = async (path, body, method, token) => {
  const response = await fetch(`${API_URL}${path}`, { body: JSON.stringify(body), method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: ADMIN_URL } })
  assert.ok(response.ok, `${method} ${path}: ${response.status} ${(await response.text()).slice(0, 400)}`)
}

const evidence = { flows: [], status: 'running' }
const step = (name) => { evidence.flows.push(name); console.log(`outbox-real: ${name}`) }
let api
let admin
let browser
const people = []
const run = async () => {
  api = await startApi({ reuseExisting: false, readyTimeoutMs: 420_000,
    entry: fileURLToPath(new URL('./api.mjs', import.meta.url)) })
  admin = await startAdmin({ reuseExisting: false })
  browser = await launchBrowser()
  const seeded = await seedTeam(api)
  const me = await call('/api/auth/me', { token: seeded.token })
  const scope = { organizationId: me.context.organizationId, projectId: seeded.project.id, teamId: seeded.team.id }
  const token = (await call('/api/auth/switch-context', { body: scope, method: 'POST', token: seeded.token })).token
  const plan = { creditsPerUsd: null, referenceCredits: 1000, ladders: { eu: [], us: [],
    global: [{ tier: 'low', provider: 'deepseek', model: 'outbox-agent', effort: 'low', deepEffort: 'medium' }] } }
  await prisma.installationSetting.upsert({ where: { key: MODEL_TIER_PLAN_SETTING_KEY },
    create: { key: MODEL_TIER_PLAN_SETTING_KEY, updatedByUserId: me.user.id, value: plan },
    update: { updatedByUserId: me.user.id, value: plan },
  })

  if (lifecycleOnly) {
    const person = await openPerson(browser, token, SHOTS, 'lifecycle')
    people.push(person)
    await walkSalesLifecycle({ prisma, person, scope: { ...scope, userId: me.user.id }, token, step })
    assert.deepEqual(person.errors, [])
    return
  }

  // The team's SMS number, which the owner manages; the agent is added to it through the channel's own route.
  const sms = await prisma.commsEndpoint.create({ data: { address: '+447700900100', externalAccountId: randomUUID(),
    label: 'Rush Brewery', organizationId: scope.organizationId, provider: 'sms', status: 'active',
    teamId: scope.teamId, grants: { create: { grantedByUserId: me.user.id, role: 'manager', userId: me.user.id } } } })
  const agent = await call('/api/v1/agents', { body: { modelTier: 'low', name: 'Rush Sales',
    systemPrompt: 'You find pubs near the brewery and introduce Rush to them.', visibility: 'team' },
  method: 'POST', token })
  await change(`/api/v1/comms/endpoints/${sms.id}/agents/${agent.id}`, { mode: 'on_request' }, 'PUT', token)
  const room = await call('/api/v1/messaging/channels', { body: { label: `pub-outreach-${randomUUID().slice(0, 6)}`,
    projectId: scope.projectId, teamId: scope.teamId, visibility: 'public' }, method: 'POST', token })
  await call(`/api/v1/agents/${agent.id}/bindings`, { body: { channelId: room.id }, method: 'POST', token })
  step('seeded a team SMS channel the owner manages, with the agent added to it and bound to a room')

  const owner = await openPerson(browser, token, SHOTS, 'owner')
  people.push(owner)
  const { page, snap } = owner
  await page.goto(`${ADMIN_URL}/channels/${room.id}`, { waitUntil: 'domcontentloaded' })
  const join = page.getByRole('button', { exact: true, name: 'Join' })
  if (await join.isVisible().catch(() => false)) await join.click()
  await submitMentionedRequest(page, agent.id, 'Rush', ASK)
  const items = await eventually(async () => {
    const rows = await prisma.outboxItem.findMany({ where: { organizationId: scope.organizationId },
      orderBy: { createdAt: 'asc' } })
    assert.equal(rows.length, PUBS.length, 'the agent prepared one message per pub')
    return rows
  }, 180_000)
  assert.equal(await prisma.commsMessage.count(), 0, 'preparing sent nothing')
  // The agent answers in the reply thread under the person's ask, where its card is.
  await page.getByTestId('reply-summary').first().click()
  const card = page.getByTestId('outbox-request-card').first()
  await card.getByText('3 messages prepared for “Pubs within ten miles”').waitFor({ timeout: 120_000 })
  await snap('room-request-card')
  step('asked the agent in the room; it prepared three messages and its card says so')

  await card.getByRole('link', { name: 'Review in the Outbox' }).click()
  await page.getByRole('heading', { level: 1, name: 'Outbox' }).or(page.getByText('To review').first()).waitFor()
  await page.getByText('The Plough Inn').first().waitFor()
  await snap('outbox-list')

  if (!prepareOnly) {
    // Edit the first message, see it marked, send it: with no SMS provider here it does not leave, and says so.
    await page.getByText('The Plough Inn').first().click()
    await page.getByText('Why Rush Sales chose them').waitFor()
    const text = page.getByRole('textbox', { name: 'Text' })
    await text.fill(`${PUBS[0].body} Cheers!`)
    await page.getByText('You edited this message.').waitFor()
    await snap('outbox-edited')
    await page.getByRole('button', { exact: true, name: 'Send text' }).click()
    await page.getByText('The account could not send it.').first().waitFor()
    await snap('outbox-send-refused')
    const refused = await prisma.outboxItem.findUniqueOrThrow({ where: { id: items[0].id } })
    assert.equal(refused.status, 'to_review')
    assert.equal(refused.failureCode, 'sender')
    assert.match(refused.body, /Cheers!$/u, 'the edit was saved with the attempt')
    step('edited and sent a text; with no SMS provider it came back to review saying it did not leave')

    // Schedule the second for a minute from now; the worker takes it at its time.
    await page.goto(`${ADMIN_URL}/comms/outbox/${items[1].id}`, { waitUntil: 'domcontentloaded' })
    await page.getByText('Rush Sales suggests sending it').waitFor()
    await page.getByRole('button', { name: 'Schedule…' }).click()
    const dialog = page.getByRole('dialog')
    const soon = new Date(Date.now() + 75_000)
    const pad = (value) => String(value).padStart(2, '0')
    await dialog.getByLabel('Send at').fill(`${soon.getFullYear()}-${pad(soon.getMonth() + 1)}-${pad(soon.getDate())}T${
      pad(soon.getHours())}:${pad(soon.getMinutes())}`)
    await snap('outbox-schedule-dialog')
    await dialog.getByRole('button', { exact: true, name: 'Schedule' }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.goto(`${ADMIN_URL}/comms/outbox/${items[1].id}?view=scheduled`, { waitUntil: 'domcontentloaded' })
    await page.getByText('scheduled by').waitFor()
    await snap('outbox-scheduled')
    const scheduled = await prisma.outboxItem.findUniqueOrThrow({ where: { id: items[1].id } })
    assert.equal(scheduled.status, 'scheduled')
    assert.ok(await prisma.queueJob.findFirst({ where: { idempotencyKey: { startsWith: `outbox-send:${items[1].id}` } } }))
    const taken = await eventually(async () => {
      const row = await prisma.outboxItem.findUniqueOrThrow({ where: { id: items[1].id } })
      assert.equal(row.status, 'to_review', 'the worker took the scheduled message at its time')
      return row
    }, 240_000)
    step(`scheduled a text; the worker took it at its time and returned it as ${taken.failureCode}`)
    await page.goto(`${ADMIN_URL}/comms/outbox/${items[1].id}`, { waitUntil: 'domcontentloaded' })
    await page.getByText('It was not sent').waitFor()
    await snap('outbox-scheduled-returned')

    // Send the third back with a note; the agent rewrites it and it returns marked Rewritten.
    await page.goto(`${ADMIN_URL}/comms/outbox/${items[2].id}`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Send back to agent…' }).click()
    await page.getByRole('dialog').getByRole('textbox').fill("Don't quote the price — invite them to a tasting.")
    await snap('outbox-send-back-dialog')
    await page.getByRole('dialog').getByRole('button', { exact: true, name: 'Send back' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    const rewritten = await eventually(async () => {
      const row = await prisma.outboxItem.findUniqueOrThrow({ where: { id: items[2].id } })
      assert.equal(row.status, 'to_review', 'the agent rewrote it')
      assert.ok(row.rewrittenAt)
      return row
    }, 180_000)
    assert.equal(rewritten.body, REWRITE.replace('Dave', 'Priya'))
    await page.goto(`${ADMIN_URL}/comms/outbox/${items[2].id}`, { waitUntil: 'domcontentloaded' })
    await page.getByText('Revision history', { exact: true }).click()
    await page.getByText("Don't quote the price — invite them to a tasting.", { exact: true }).waitFor()
    await snap('outbox-rewritten')
    step('sent one back with a note; the agent read it, rewrote it and it returned marked rewritten')

    // Set one aside and restore it, then the menu's counts as they stand.
    await page.getByRole('button', { exact: true, name: 'Don’t send' }).click()
    await page.goto(`${ADMIN_URL}/comms/outbox/${items[2].id}?view=skipped`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Review again' }).click()
    await eventually(async () => assert.equal((await prisma.outboxItem.findUniqueOrThrow({
      where: { id: items[2].id },
    }))
      .status, 'to_review'))
    step('set one aside with Don’t send and took it back into review')

  } else {
    assert.equal(await prisma.commsMessage.count(), 0, 'prepare-only never sends')
    assert.ok((await prisma.outboxItem.findMany()).every(item => item.status === 'to_review'))
    assert.equal(await prisma.queueJob.count({ where: { topic: 'outbox.send' } }), 0)
    step('prepare-only: all messages remain for human review; no send or schedule was attempted')
  }

  await page.goto(`${ADMIN_URL}/channels/${room.id}`, { waitUntil: 'domcontentloaded' })
  await page.getByTestId('reply-summary').first().click()
  await card.getByText('to review', { exact: false }).waitFor()
  await snap('room-request-card-after')

  // The Clients menu as it now stands, with the Outbox above the Inbox.
  await page.goto(`${ADMIN_URL}/comms/inbox`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('link', { name: /To review/u }).first().waitFor()
  await snap('clients-menu')

  if (!prepareOnly) {
    await exerciseRichOutbox({ prisma, model, scope, userId: me.user.id, token, agent, room, page, change, snap,
      capture: smtpCapture })
    step('prepared a Documents picture and card, reviewed sharing, and sent both in the SMTP message')
  }

  const phone = await openPerson(browser, token, SHOTS, 'owner-phone', 390)
  people.push(phone)
  await phone.page.goto(`${ADMIN_URL}/comms/outbox`, { waitUntil: 'domcontentloaded' })
  await phone.page.getByText('The Plough Inn').first().waitFor()
  await phone.snap('outbox-list')
  await phone.page.getByText('The Plough Inn').first().click()
  await phone.page.getByText('Why Rush Sales chose them').waitFor()
  await phone.page.waitForTimeout(1_000)
  await phone.snap('outbox-message')
  await phone.page.goto(`${ADMIN_URL}/comms`, { waitUntil: 'domcontentloaded' })
  await phone.page.getByText('Outbox').first().waitFor()
  // The menu counts arrive with the summary read; the picture waits for them.
  await phone.page.getByRole('link', { name: /To review/u }).filter({ hasText: /\d/u }).first().waitFor()
  await phone.page.waitForTimeout(500)
  await phone.snap('clients-menu')
  for (const person of people) assert.deepEqual(person.errors, [], 'no browser page errors')
}

try {
  await run()
  evidence.status = 'passed'
  console.log(`outbox-real: passed; pictures in ${SHOTS}`)
} catch (error) {
  evidence.status = 'failed'
  evidence.error = String(error)
  for (const [index, person] of people.entries()) await person.snap(`failure-${index}`).catch(() => undefined)
  throw error
} finally {
  await writeFile(resolve(SHOTS, 'result.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  await writeFile(resolve(SHOTS, 'model-calls.json'), `${JSON.stringify(model.calls, null, 2)}\n`)
  for (const server of [api, admin].filter(Boolean)) await writeFile(resolve(SHOTS, `${server.label}.log`), server.output())
  for (const person of people) await person.context.close().catch(() => undefined)
  if (browser) await browser.close()
  await stopProcess(admin)
  await stopProcess(api)
  await model.close()
  await prisma.$disconnect()
}
