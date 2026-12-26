// From the repo root, with an exclusive, freshly migrated loopback DATABASE_URL
// whose database name begins nessie_support_, and a Chromium (CHROMIUM_PATH):
//   node admin/e2e/live-progress/run.mjs
// Requires the installed workspace, generated Prisma client and built packages.
//
// Live progress as its owner sees it on the web (docs/standards/live-progress.md):
// Petra asks her assistant for it, Settings › Notifications shows it with its
// name and standing, follows a ticket that moves, stops it, and switches it off,
// after which asking again puts nothing on her phone. A scripted model stands in
// for inference; `judgement.mjs` asks a real one. Nothing is sent to a phone.
// Screenshots go to e2e/screenshots/live-progress, or LIVE_PROGRESS_SCREENSHOTS.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { PrismaClient } from '@prisma/client'
import { startCardModel } from '../chat-surface/card-conversation-model.mjs'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import {
  isolateEnvironment, personalAssistant, post, signIn, startSupportStack, waitFor,
} from '../nessie-support/stack.mjs'

const SCREENSHOTS = process.env.LIVE_PROGRESS_SCREENSHOTS?.trim()
  || resolve(REPO_ROOT, 'e2e', 'screenshots', 'live-progress')
const TICKETS = ['Move the invoices', 'Fix the login page', 'Write the price list']
const ASK = 'Give me live progress on the three launch tickets.'
const TOOL = 'live_progress_start'

const callTool = (toolName, args, toolCallId) => ({ toolCalls: [{ toolName, arguments: args, toolCallId }] })

async function exercise(prisma, model, browser, seed) {
  const token = await signIn(seed.petra, seed.home, seed.organizationId)
  const assistant = await personalAssistant(token)
  const tickets = []
  for (const title of TICKETS) {
    tickets.push(await prisma.task.create({ data: { organizationId: seed.organizationId,
      projectId: seed.home.projectId, title, status: 'inbox' }, select: { id: true } }))
  }
  await post('/api/v1/messaging/devices', token, { platform: 'android', token: randomUUID(), liveProgress: {} })

  /** Ask in the chat; the scripted agent starts it. Returns what the tool answered. */
  const ask = async (phase, ticketIds) => {
    model.begin(phase, () => [
      callTool('tool_catalog', { action: 'search', query: TOOL }, `${phase}-find`),
      callTool('tool_catalog', { action: 'load', operationIds: [TOOL] }, `${phase}-load`),
      callTool(TOOL, { ticketIds }, `${phase}-start`),
      { text: 'Done.' },
    ])
    const before = await prisma.toolCall.count({ where: { toolName: TOOL } })
    await post(`/api/v1/messaging/threads/${assistant.thread.id}/messages`, token, { content: ASK })
    return waitFor(`${phase} tool call`, async () => {
      const calls = await prisma.toolCall.findMany({ where: { toolName: TOOL, endedAt: { not: null } },
        orderBy: { startedAt: 'desc' } })
      return calls.length > before && calls[0]
    }, 240_000)
  }

  const view = await openViewportContext(browser, { name: 'desktop', token })
  const { page, errors } = await view.newPage()
  const section = page.getByTestId('live-progress-settings')
  const shot = async (name) => {
    await section.scrollIntoViewIfNeeded()
    await page.screenshot({ path: resolve(SCREENSHOTS, `${name}.png`) })
  }
  await mkdir(SCREENSHOTS, { recursive: true })
  await page.goto(`${ADMIN_URL}/settings/notifications`, { waitUntil: 'domcontentloaded' })
  await section.getByText('Nothing is on your phone right now.').waitFor({ timeout: 180_000 })
  await shot('01-nothing')

  // 1. Asked for in the chat, it is listed with its name and standing.
  const started = await ask('first', tickets.map(({ id }) => id))
  assert.match(started.outputPreview, /Live progress is on their phone now/)
  await section.getByText('3 tickets', { exact: true }).waitFor({ timeout: 60_000 })
  await section.getByText('Tickets 0/3', { exact: false }).waitFor({ timeout: 60_000 })

  // 2. A ticket moves, and the row follows without anybody reporting it.
  await prisma.task.update({ where: { id: tickets[0].id }, data: { status: 'done' } })
  await prisma.task.update({ where: { id: tickets[1].id }, data: { status: 'in_progress' } })
  await section.getByText('Tickets 1/3', { exact: false }).waitFor({ timeout: 60_000 })
  await shot('02-following')

  // 3. Stop takes it off.
  await section.getByRole('button', { name: 'Take “3 tickets” off your phone' }).click()
  await section.getByText('Nothing is on your phone right now.').waitFor({ timeout: 60_000 })
  assert.equal(await prisma.liveProgress.count({ where: { endedAt: null } }), 0)
  assert.equal(new URL(page.url()).pathname, '/settings/notifications')

  // 4. Switched off, asking again puts nothing on the phone.
  await section.getByRole('switch').click()
  await waitFor('the saved switch', async () => {
    const { preferences } = await prisma.user.findFirstOrThrow({ where: { email: seed.petra.email } })
    return preferences?.pushLiveProgress === false
  })
  const refused = await ask('second', [tickets[1].id])
  assert.match(refused.outputPreview, /switched live progress or notifications off/)
  assert.equal(await prisma.liveProgress.count({ where: { endedAt: null } }), 0)
  await shot('03-switched-off')
  assert.deepEqual(errors, [])
  await view.close()
}

isolateEnvironment(['CHROMIUM_PATH', 'LIVE_PROGRESS_SCREENSHOTS'])
const prisma = new PrismaClient()
let stack, admin, model, browser
try {
  model = await startCardModel()
  stack = await startSupportStack(prisma, { NESSIE_MODEL_BASE_URL: `${model.url}/v1`, NESSIE_MODEL_NAME: 'mock-model',
    NESSIE_EMBEDDING_BASE_URL: `${model.url}/v1` })
  admin = await startAdmin({ reuseExisting: false, readyTimeoutMs: 420_000 })
  browser = await launchBrowser()
  await exercise(prisma, model, browser, stack.seed)
  console.log(`Live progress passed: asked for, followed, stopped and switched off. Screenshots: ${SCREENSHOTS}`)
} finally {
  await browser?.close()
  await stopProcess(admin)
  await stack?.stop()
  await model?.close()
  await prisma.$disconnect()
}
