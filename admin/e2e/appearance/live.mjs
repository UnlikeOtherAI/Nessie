// Real API, PostgreSQL and production router; use an exclusive disposable database.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { PrismaClient } from '@prisma/client'
import { startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { seedTeam, call } from '../navigation/lib/seed.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

if (!process.env.DATABASE_URL?.includes('/appearance_navigation_live')) {
  throw new Error('Use an exclusive appearance_navigation_live database')
}
const api = await startApi({ reuseExisting: false })
let admin
let browser
const db = new PrismaClient()
try {
  admin = await startAdmin({ workspaceSources: true })
  const seed = await seedTeam(api)
  await call('/api/auth/me/navigation-sections', { token: seed.token, method: 'PATCH',
    body: { teamId: seed.team.id, order: [] } })
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
  await warmAdmin(browser, '/settings/appearance')
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  await context.addInitScript(token => localStorage.setItem('nessie.admin.token', token), seed.token)
  await context.route('https://unlikeotherai.com/_metrics/**', route => route.fulfill({ status: 204,
    headers: { 'access-control-allow-origin': '*' } }))
  const page = await context.newPage()
  let subscribed
  const activityReady = new Promise(resolve => { subscribed = resolve })
  let appearanceEvents = 0
  page.on('websocket', socket => {
    if (new URL(socket.url()).pathname !== '/api/v1/messaging/activity') return
    socket.on('framereceived', ({ payload }) => {
      const message = JSON.parse(payload.toString())
      if (message.type === 'subscribed') subscribed()
      if (message.event === 'appearance.updated' && message.data.source === 'preferences') appearanceEvents++
    })
  })
  page.setDefaultTimeout(30_000)
  await page.goto(`${adminUrl}/settings/profile`)
  await page.getByRole('link', { name: 'Appearance', exact: true }).click()
  await Promise.race([activityReady, new Promise((_, reject) => {
    const timeout = setTimeout(() => reject(new Error('Appearance activity connection was not admitted')), 10_000)
    timeout.unref()
  })])
  for (const [theme, focusModeEnabled] of [['midnight', true], ['daylight', false]]) {
    const before = appearanceEvents
    await call('/api/auth/me/preferences', { token: seed.token, method: 'PATCH', body: { theme, focusModeEnabled } })
    await page.waitForFunction(([theme, focus]) => document.documentElement.dataset.theme === theme
      && document.querySelector('.admin-frame')?.classList.contains('focus-mode') === focus,
      [theme, focusModeEnabled], { timeout: 5000 })
    assert.ok(appearanceEvents > before, 'The server delivered the saved appearance over the activity socket')
  }
  const second = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const session = await call('/api/auth/dev-login')
  const receiver = await call('/api/auth/me', { token: seed.token })
  const userId = (await call('/api/auth/me', { token: session.token })).user.id
  assert.equal(userId, receiver.user.id)
  // A local test installation permits the same account in two independent organisations.
  // Reuse the second membership on repeat runs against this exclusive fixture database.
  const target = await db.$transaction(async tx => {
    const name = `Appearance second organisation ${userId}`
    const org = await tx.organization.findFirst({ where: { name } }) ?? await tx.organization.create({ data: { name } })
    const project = await tx.project.findFirst({ where: { organizationId: org.id } })
      ?? await tx.project.create({ data: { name: 'Appearance', organizationId: org.id } })
    const team = await tx.team.findFirst({ where: { projectId: project.id } })
      ?? await tx.team.create({ data: { name: 'Appearance', projectId: project.id } })
    await tx.organizationMember.createMany({ data: [{ organizationId: org.id, userId, role: 'admin' }], skipDuplicates: true })
    await tx.projectMember.createMany({ data: [{ projectId: project.id, userId }], skipDuplicates: true })
    await tx.teamMember.createMany({ data: [{ teamId: team.id, userId }], skipDuplicates: true })
    return { organizationId: org.id, projectId: project.id, teamId: team.id }
  })
  assert.notEqual(target.organizationId, receiver.context.organizationId)
  const switched = await call('/api/auth/switch-context', { token: session.token, method: 'POST', body: target })
  const senderAccount = await call('/api/auth/me', { token: switched.token })
  assert.equal(senderAccount.context.organizationId, target.organizationId)
  assert.equal(senderAccount.context.teamId, target.teamId)
  await second.addInitScript(token => localStorage.setItem('nessie.admin.token', token), switched.token)
  const sender = await second.newPage()
  await sender.goto(`${adminUrl}/settings/appearance`)
  for (const enabled of [true, false]) {
    const before = appearanceEvents
    await sender.getByRole('button', { name: enabled ? 'Turn on focus mode' : 'Turn off focus mode', exact: true }).click()
    await page.waitForFunction(focus => document.querySelector('.admin-frame')?.classList.contains('focus-mode') === focus,
      enabled, { timeout: 5000 })
    assert.ok(appearanceEvents > before, 'A second signed-in session toggled Focus from its toolbar')
  }
  await second.close()
  await page.getByRole('tab', { name: 'Sections', exact: true }).click()
  await page.getByRole('button', { name: 'Move Clients up', exact: true }).click()
  await page.getByText('Saved', { exact: true }).waitFor()
  const saved = await call('/api/auth/me', { token: seed.token })
  assert.equal(saved.user.preferences.navigationSections[seed.team.id][0], 'comms')
  await page.reload()
  await page.getByRole('button', { name: 'Move Clients up', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Move Clients up', exact: true }).isDisabled(), true)
  await page.getByRole('button', { name: 'Add project', exact: true }).click()
  await page.getByRole('button', { name: 'Choose a project', exact: true }).click()
  await page.getByRole('option', { name: seed.project.name, exact: true }).click()
  await page.getByRole('button', { name: 'Add shortcut', exact: true }).click()
  await page.getByText('Saved', { exact: true }).waitFor()
  const shortcut = page.locator('.admin-sidebar-rail nav').getByRole('link', { name: seed.project.name, exact: true })
  await shortcut.waitFor()
  await shortcut.click()
  await page.waitForURL(`**/projects/${seed.project.id}`)
  await page.getByRole('heading', { name: seed.project.name, exact: true }).waitFor()
  await page.getByRole('navigation', { name: 'Project sections', exact: true }).getByRole('link')
    .filter({ hasText: 'The knowledge this project writes down and searches.' }).waitFor()
  assert.equal(await shortcut.getAttribute('aria-current'), 'page')
  const updated = await call('/api/auth/me', { token: seed.token })
  assert.ok(updated.user.preferences.navigationSections[seed.team.id].includes(`project:${seed.project.id}`))
  console.log('Real Appearance doorway, order save/reload and project shortcut navigation passed on Maxis.')
  await context.close()
} finally { await db.$disconnect(); await browser?.close(); await admin?.stop(); await stopProcess(api) }
