import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, databaseUrl } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { call, seedTeam } from '../navigation/lib/seed.mjs'

// No paid inference or remote research. All records and API reads are local.
for (const name of ['LEDGER_PROXY_TOKEN', 'UOA_BASE_URL', 'UOA_CLIENT_SECRET',
  'UOA_CONFIG_JWT_PRIVATE_KEY_B64', 'UOA_CONFIG_URL', 'UOA_DOMAIN']) delete process.env[name]
Object.assign(process.env, { NESSIE_MODE: 'local', NESSIE_DB_URL: databaseUrl() })
const shots = resolve(process.env.NESSIE_REMINDER_EVIDENCE ?? 'e2e/screenshots/reminder-details-real')
const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl() } } })
let api, admin, browser, agent, threadId, run, activePage
const chooseSection = async (page, label) => {
  const tab = page.getByRole('tab', { name: label, exact: true })
  if (await tab.count()) return tab.click()
  await page.locator('button.tabbar-trigger[aria-label="Details sections"]').click()
  await page.locator('[role="listbox"][aria-label="Details sections"] .tabbar-option', { hasText: label }).click()
}
// Desktop Details owns an overlay Back; phone Details uses the route Back.
const closeDetails = async (page) => {
  const overlayBack = page.getByRole('button', { name: 'Close Details', exact: true })
  const routeBack = page.getByRole('button', { name: 'Back to conversation', exact: true })
  await overlayBack.or(routeBack).click()
}
const openDetails = async (page) => {
  const button = page.getByRole('button', { name: 'Details', exact: true })
  const more = page.getByRole('button', { name: 'More page actions', exact: true }).last()
  await button.or(more).first().waitFor()
  if (await button.isVisible()) return button.click()
  await more.click()
  await page.getByRole('menuitem', { name: 'Details', exact: true }).click()
}
try {
  api = await startApi({ reuseExisting: false })
  assert.equal((await fetch(`${API_URL}/api/health`)).status, 200)
  admin = await startAdmin({ reuseExisting: false })
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  const seed = await seedTeam(api)
  const me = await call('/api/auth/me', { token: seed.token })
  const channel = seed.channels[0]
  agent = await prisma.agent.create({ data: { name: 'Reminder doorway agent', visibility: 'team',
    organizationId: me.context.organizationId, teamId: me.context.teamId, projectId: channel.projectId } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const started = await call(`/api/v1/agents/${agent.id}/conversations`, { token: seed.token, method: 'POST',
    body: { channelId: channel.id, title: 'Reminder doorway conversation' } })
  threadId = started.conversation.id
  assert.notEqual(threadId, channel.defaultThreadId)
  run = await prisma.run.create({ data: { agentId: agent.id, threadId, status: 'completed' } })
  browser = await launchBrowser()
  await mkdir(shots, { recursive: true })
  for (const width of [1280, 390]) {
    const reminder = await prisma.agentReminder.create({ data: { agentId: agent.id, threadId,
      createdByRunId: run.id, dueAt: new Date(Date.now() + 86_400_000), note: 'Check report in this conversation' } })
    assert.equal((await call(`/api/v1/messaging/threads/${threadId}/reminders`, { token: seed.token })).reminders.length, 1)
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    await context.addInitScript((token) => localStorage.setItem('nessie.admin.token', token), seed.token)
    const page = await context.newPage()
    activePage = page
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.setDefaultTimeout(60_000)
    page.setDefaultNavigationTimeout(120_000)
    const origin = `${ADMIN_URL}/channels/${channel.id}/threads/${threadId}`
    await page.goto(origin, { waitUntil: 'domcontentloaded' })
    await openDetails(page)
    await page.waitForURL(`${origin}/info`)
    await page.getByText(reminder.note, { exact: true }).waitFor()
    // Content appears before the shared transition has finished entering the viewport.
    await page.waitForFunction(() => {
      const details = document.querySelector('[data-testid="conversation-details"]')
      const bounds = details?.getBoundingClientRect()
      return bounds && bounds.left >= 0 && bounds.right <= innerWidth + 1
    })
    const reminderCancel = page.getByRole('button', { name: 'Cancel', exact: true })
    const cancelBox = await reminderCancel.boundingBox()
    assert.ok(cancelBox && cancelBox.x >= 0 && cancelBox.x + cancelBox.width <= width,
      'Cancellation must be reachable without automatic horizontal scrolling')
    const contentWidths = await page.getByTestId('conversation-details').locator('.admin-page-body').evaluate(body => ({
      client: body.clientWidth, scroll: body.scrollWidth,
    }))
    assert.ok(contentWidths.scroll <= contentWidths.client + 1,
      `Details content must fit its owning pane: ${JSON.stringify(contentWidths)}`)
    await page.screenshot({ path: resolve(shots, `thread-details-${width}.png`) })
    const historyLength = await page.evaluate(() => history.length)
    await chooseSection(page, 'People')
    await page.waitForURL(`${origin}/info/members`)
    await chooseSection(page, 'General')
    await page.waitForURL(`${origin}/info`)
    assert.equal(await page.evaluate(() => history.length), historyLength)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByText(reminder.note, { exact: true }).waitFor()
    await closeDetails(page)
    await page.waitForURL(origin)
    await openDetails(page)
    await page.getByText(reminder.note, { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.getByText(reminder.note, { exact: true }).waitFor({ state: 'detached' })
    assert.equal((await prisma.agentReminder.findUniqueOrThrow({ where: { id: reminder.id } })).status, 'cancelled')
    await closeDetails(page)
    await page.waitForURL(origin)
    // The ordinary channel doorway remains its General thread's Details.
    await page.goto(`${ADMIN_URL}/channels/${channel.id}`, { waitUntil: 'domcontentloaded' })
    await openDetails(page)
    await page.waitForURL(`${ADMIN_URL}/channels/${channel.id}/info`)
    assert.equal(await page.getByText(reminder.note, { exact: true }).count(), 0)
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`reminder-details-real: exact thread, section/reload/Back/cancel and channel General passed ${width}px`)
  }
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    await activePage.screenshot({ path: resolve(shots, 'failure.png'), fullPage: true })
    console.error(await activePage.locator('body').innerText())
  }
  throw error
} finally {
  try {
    await browser?.close()
    if (agent) await prisma.agentReminder.deleteMany({ where: { agentId: agent.id } })
    if (run) await prisma.run.deleteMany({ where: { id: run.id } })
    if (threadId) await prisma.thread.deleteMany({ where: { id: threadId } })
    if (agent) await prisma.agent.deleteMany({ where: { id: agent.id } })
  } finally {
    await prisma.$disconnect()
    await stopProcess(admin)
    await stopProcess(api)
  }
}
