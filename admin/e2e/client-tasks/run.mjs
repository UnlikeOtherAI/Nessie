import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { assertAdvertisedCoverage } from '../../../packages/site-agent-browser/e2e/capabilities/assert-advertised-coverage.mjs'
import { inspectWithTransientRetry } from '../site-agent-clients/inspect.mjs'
import { openChatDoorway, closeChatRail } from '../site-agent-pilot/header-doorway.mjs'
import { createCrmFixture } from '../crm-records/fixtures.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const shots = resolve(process.env.CLIENT_TASK_SHOTS_DIR ?? '../tmp/crm-tasks/screenshots')
const before = process.env.CLIENT_TASK_BEFORE === '1'
const pilotReview = process.env.CLIENT_TASK_PILOT_REVIEW === '1'
const json = (route, data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })
const fixture = () => {
  const base = createCrmFixture('deepcrm')
  const people = [{ id: base.ids.user, displayName: 'Alex Example' },
    { id: base.ids.colleague, displayName: 'Maya Example' }]
  const reference = { provider: 'deepcrm', teamId: base.ids.team, objectId: 'obj-company', recordId: 'record-1' }
  const make = (id, title, user, date) => ({ task: { id, title, clientReference: reference,
    dueDate: date, remindAt: date, status: 'assigned', assigneeUserId: user,
    assigneeName: people.find(person => person.id === user).displayName },
    clientLabel: 'Harbour Workshop', history: [{ id: `${id}-created`, eventType: 'created', payload: {},
      createdAt: '2026-10-01T10:00:00Z' }] })
  const items = [make('11111111-aaaa-4111-8111-111111111111', 'Prepare the venue proposal', base.ids.user, '2026-01-02T10:00:00Z'),
    make('22222222-aaaa-4222-8222-222222222222', 'Confirm the group contact', base.ids.colleague, '2027-11-04T10:00:00Z')]
  let refuse = false
  let failSave = false
  let paged = false
  let bell = false
  let bellRead = false
  let delay = 0
  const respond = async (route, request) => {
    const url = new URL(request.url()); const path = url.pathname
    if (path === '/api/site-agent/pilot') return json(route, { enabled: pilotReview, canTeach: false })
    if (pilotReview && path === '/api/site-agent/page') return json(route, { recorded: true })
    if (bell && path === '/api/alerts/summary') return json(route, { assignedWork: { projects: {}, total: 0 },
      knowledge: { projects: {}, total: 0 }, unreadCount: bellRead ? 0 : 1 })
    if (bell && path === '/api/alerts') return route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ data: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', kind: 'task_due',
        taskId: '44444444-aaaa-4444-8444-444444444444', actorDisplayName: null, actorUserId: null, actorAgentId: null,
        readAt: bellRead ? new Date().toISOString() : null, createdAt: new Date().toISOString(),
        isAnnouncement: false, metadata: null }],
      meta: { hasMore: false, nextCursor: null, prevCursor: null } }) })
    if (bell && path === '/api/alerts/read') { bellRead = true; return json(route, { read: 1, unreadCount: 0 }) }
    if (!path.startsWith('/api/comms/tasks')) return base.respond(route, request)
    if (delay) await new Promise(resolve => setTimeout(resolve, delay))
    if (refuse) return route.fulfill({ status: 503, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'CRM_UNAVAILABLE', message: 'CRM_UNAVAILABLE' } }) })
    if (failSave && request.method() === 'POST') return route.fulfill({ status: 503, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'UNAVAILABLE' } }) })
    if (path === '/api/comms/tasks/people') return json(route, people)
    if (path === '/api/comms/tasks' && request.method() === 'GET') {
      if (paged) return json(route, url.searchParams.get('cursor') ? { items: [items[1]],
        meta: { hasMore: false, nextCursor: null, prevCursor: null } } : { items: [],
        meta: { hasMore: true, nextCursor: 'synthetic-next-page', prevCursor: null } })
      const who = url.searchParams.get('assignee') ?? 'me'
      const state = url.searchParams.get('state') ?? 'open'
      return json(route, { items: items.filter(item => (who === 'all' || item.task.assigneeUserId === (who === 'me' ? base.ids.user : who))
        && (state === 'history' ? ['done', 'cancelled', 'failed'].includes(item.task.status) : !['done', 'cancelled', 'failed'].includes(item.task.status))
        && (state !== 'overdue' || new Date(item.task.dueDate) < new Date())), meta: { hasMore: false, nextCursor: null, prevCursor: null } })
    }
    if (path === '/api/comms/tasks' && request.method() === 'POST') {
      const body = request.postDataJSON()
      const item = make(`${String(items.length + 1).repeat(8)}-aaaa-4333-8333-333333333333`, body.title, body.assigneeUserId, body.dueDate)
      item.task.remindAt = body.remindAt
      items.push(item); return json(route, item)
    }
    const item = items.find(item => item.task.id === path.split('/').at(-1))
    if (!item) return route.fulfill({ status: 404, body: '{}' })
    if (request.method() === 'POST') {
      const body = request.postDataJSON()
      const from = body.action === 'reschedule'
        ? { dueDate: item.task.dueDate, remindAt: item.task.remindAt } : item.task.status
      if (body.action === 'reschedule') { item.task.dueDate = body.dueDate; item.task.remindAt = body.remindAt }
      else item.task.status = body.action === 'complete' ? 'done' : 'cancelled'
      item.history.push({ id: `${item.task.id}-${item.history.length}`, eventType: body.action === 'reschedule' ? 'schedule_changed' : 'status_changed',
        createdAt: new Date().toISOString(), payload: { ...(body.reason ? { reason: body.reason } : {}), from,
          to: body.action === 'reschedule' ? { dueDate: item.task.dueDate, remindAt: item.task.remindAt } : item.task.status } })
    }
    return json(route, item)
  }
  return { ...base, respond, items, reference, people, setRefuse: value => { refuse = value },
    setDelay: value => { delay = value }, setSaveFailure: value => { failSave = value },
    setPaging: value => { paged = value }, setBell: value => {
      bell = value
      if (value) items.push(make('44444444-aaaa-4444-8444-444444444444', 'Review the account next step',
        base.ids.user, '2026-01-02T10:00:00Z'))
    } }
}
const inspectTaskPage = async (page, label) => {
  if (!await page.evaluate(() => Boolean(window.__siteAgentClientsFixture))) {
    await page.addScriptTag({ type: 'module', url: '/e2e/site-agent-clients/bridge.ts' })
    await page.waitForFunction(() => window.__siteAgentClientsFixture)
  }
  const observed = await inspectWithTransientRetry(() => page.evaluate(() =>
    window.__siteAgentClientsFixture.inspectWithInventory()))
  await assertAdvertisedCoverage(page, observed.snapshot, label, observed.inventory)
  return observed.snapshot.value
}
const take = async (page, width, state) => {
  if (!before && new URL(page.url()).pathname.startsWith('/comms/tasks')) await inspectTaskPage(page, state)
  await page.screenshot({ path: resolve(shots, `${before ? 'before' : 'after'}-${width}-${state}.png`), fullPage: true })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false,
    `${state} has no horizontal overflow`)
}
const openTasksTab = async page => {
  const tab = page.getByRole('tab', { name: 'Next steps', exact: true })
  if (await tab.isVisible()) return tab.click()
  await page.getByRole('button', { name: 'Record sections', exact: true }).click()
  await page.getByRole('option', { name: 'Next steps', exact: true }).click()
}
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/comms/businesses')
  for (const width of [1280, 390]) {
    const data = fixture()
    const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'Europe/London' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
      class QuietWebSocket extends EventTarget { static OPEN = 1; readyState = 1; close() {} send() {} }
      window.WebSocket = QuietWebSocket
    })
    await context.route('**/api/**', (route, request) => data.respond(route, request))
    const page = await context.newPage(); const errors = []; const network = []; const consoleErrors = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    page.on('response', response => { if (response.status() >= 400) network.push([response.status(), new URL(response.url()).pathname]) })
    page.on('requestfailed', request => network.push([request.failure()?.errorText, new URL(request.url()).pathname]))
    page.setDefaultTimeout(30000)
    try {
      if (pilotReview) {
        for (const [state, path, heading] of [
          ['home', '/comms/tasks', 'Tasks'],
          ['detail', `/comms/tasks/${data.items[0].task.id}`, data.items[0].task.title],
          ['create', `/comms/tasks/new?${new URLSearchParams(data.reference)}`, 'Add next step'],
        ]) {
          await page.goto(`${adminUrl}${path}`)
          await page.getByRole('heading', { name: heading, exact: true }).waitFor()
          const template = await page.evaluate(async () => {
            const { siteAgentRouteTemplate } = await import('/src/navigation/site-agent-route.ts')
            return siteAgentRouteTemplate(location.pathname)
          })
          assert.equal(template, before ? null : state === 'home' ? '/comms/tasks' : '/comms/tasks/:taskId')
          await take(page, width, `pilot-${state}-closed`)
          if (!before) {
            await openChatDoorway(page, { hasHelp: false })
            await page.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
            await take(page, width, `pilot-${state}-chat`)
            await closeChatRail(page, { hasHelp: false })
          }
        }
        continue
      }
      await page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
      const menu = page.getByRole('navigation', { name: 'Clients', exact: true })
      await menu.locator('a[href="/comms/businesses"]').waitFor()
      assert.equal(await menu.locator('a[href="/comms/tasks"]').count(), before ? 0 : 1)
      await take(page, width, 'clients-menu')
      await menu.locator('a[href="/comms/businesses"]').click()
      await page.getByRole('heading', { name: 'Businesses', exact: true }).waitFor()
      await page.getByRole('link', { name: /^Harbour Workshop/ }).click()
      await page.getByRole('heading', { name: 'Harbour Workshop', exact: true }).waitFor()
      await take(page, width, 'company-details')
      if (width < 600) {
        await page.getByRole('button', { name: 'Record sections', exact: true }).click()
        await page.getByRole('listbox').waitFor()
        await take(page, width, 'company-sections-menu')
        await page.keyboard.press('Escape')
      }
      if (before) continue
      const existing = data.items.splice(0)
      data.setDelay(1800)
      await openTasksTab(page)
      await page.getByText('Loading tasks…', { exact: true }).waitFor()
      await take(page, width, 'company-next-steps-loading')
      await page.getByText('No next steps yet. Add the first action for this record.', { exact: true }).waitFor()
      await take(page, width, 'company-next-steps-empty')
      data.setDelay(0)
      data.items.push(...existing)
      await page.reload()
      await page.getByText('Prepare the venue proposal', { exact: true }).waitFor()
      await take(page, width, 'company-next-steps')
      await page.getByRole('link', { name: 'Add next step', exact: true }).click()
      await page.getByRole('heading', { name: 'Add next step', exact: true }).waitFor()
      await take(page, width, 'create-empty')
      await page.getByLabel('Next step', { exact: true }).fill('Review the synthetic venue plan')
      await page.getByLabel('New date', { exact: true }).fill('2027-11-03T10:00')
      await page.getByLabel('Reminder time', { exact: true }).fill('2027-11-03T09:30')
      await take(page, width, 'create-filled')
      await page.getByRole('checkbox', { name: 'Set a reminder', exact: true }).uncheck()
      await take(page, width, 'create-no-reminder')
      await page.getByRole('checkbox', { name: 'Set a reminder', exact: true }).check()
      data.setSaveFailure(true)
      await page.getByRole('button', { name: 'Add next step', exact: true }).click()
      await page.getByText('The change could not be saved. Try again.', { exact: true }).waitFor()
      await take(page, width, 'create-save-error')
      data.setSaveFailure(false)
      await page.getByRole('button', { name: 'Add next step', exact: true }).click()
      await page.getByRole('heading', { name: 'Review the synthetic venue plan', exact: true }).waitFor()
      assert.equal(data.items.at(-1).task.remindAt, '2027-11-03T09:30:00.000Z')
      await page.getByText('Times shown in Europe/London', { exact: true }).waitFor()
      await take(page, width, 'created-detail')
      await page.getByRole('button', { name: 'Choose a new date', exact: true }).click()
      await page.getByLabel('New date', { exact: true }).fill('2027-11-05T10:00')
      await page.getByLabel('Reminder time', { exact: true }).fill('2027-11-05T09:45')
      await page.getByLabel('Reason (optional)', { exact: true }).fill('Waiting for the venue contact')
      await take(page, width, 'reschedule-form')
      await page.getByRole('button', { name: 'Save date', exact: true }).click()
      await page.getByRole('button', { name: 'Save date', exact: true }).waitFor({ state: 'hidden' })
      await page.getByText('Waiting for the venue contact', { exact: true }).waitFor()
      await take(page, width, 'rescheduled-history')
      await page.getByRole('button', { name: 'Cancel task', exact: true }).click()
      assert.equal(await page.getByLabel('Reason (optional)', { exact: true }).inputValue(), '',
        'a cancellation starts with its own optional reason')
      await take(page, width, 'cancel-optional-reason')
      await page.getByRole('button', { name: 'Confirm cancellation', exact: true }).click()
      await page.getByText('Cancelled', { exact: true }).first().waitFor()
      await take(page, width, 'cancelled-history')
      await page.goto(`${adminUrl}/comms`)
      await menu.getByRole('link', { name: 'Tasks', exact: true }).click()
      await page.getByText('Prepare the venue proposal', { exact: true }).waitFor()
      assert.equal(await page.getByText('Confirm the group contact', { exact: true }).count(), 0, 'Mine excludes colleague')
      await take(page, width, 'mine')
      const taskControls = await inspectTaskPage(page, 'tasks-overdue-filter')
      const show = taskControls.controls.find(control => control.role === 'combobox' && control.name === 'Show')
      assert.ok(show, 'the Task status filter is advertised by the current-page driver')
      const selection = await page.evaluate(({ ref }) =>
        window.__siteAgentClientsFixture.tools.execute('page_select', { ref, value: 'overdue' }), show)
      assert.equal(selection.status, 'dispatched')
      await page.waitForURL(url => url.searchParams.get('state') === 'overdue')
      await take(page, width, 'overdue')
      await page.getByLabel('Assigned to', { exact: true }).selectOption('all')
      await page.waitForURL(url => url.searchParams.get('assignee') === 'all')
      await page.getByLabel('Show', { exact: true }).selectOption('open')
      await page.waitForURL(url => url.searchParams.get('state') === 'open')
      await page.getByText('Confirm the group contact', { exact: true }).waitFor()
      const picker = page.getByPlaceholder('Choose a person')
      await picker.fill('Maya')
      await page.getByRole('button', { name: /Maya Example/ }).click()
      await page.waitForURL(url => url.searchParams.get('assignee') === data.ids.colleague)
      await page.getByText('Prepare the venue proposal', { exact: true }).waitFor({ state: 'hidden' })
      await page.getByText('Confirm the group contact', { exact: true }).waitFor()
      assert.equal(await page.getByText('Prepare the venue proposal', { exact: true }).count(), 0)
      await take(page, width, 'assignee')
      await page.goto(`${adminUrl}/comms/tasks/${data.items[0].task.id}`)
      await page.getByRole('button', { name: 'Mark done', exact: true }).click()
      await page.getByText('Completed', { exact: true }).first().waitFor()
      await take(page, width, 'completed-history')
      const failed = structuredClone(data.items[0])
      failed.task.id = '55555555-aaaa-4555-8555-555555555555'
      failed.task.title = 'Review the venue plan'; failed.task.status = 'failed'
      failed.history = [failed.history[0], { id: 'synthetic-failed-status', eventType: 'status_changed',
        createdAt: new Date().toISOString(), payload: { from: 'assigned', to: 'failed' } }]
      data.items.push(failed)
      await page.goto(`${adminUrl}/comms/tasks/${failed.task.id}`)
      await page.getByText('Failed', { exact: true }).first().waitFor()
      await take(page, width, 'failed-history')
      await page.goto(`${adminUrl}/comms/tasks?state=history`)
      await page.getByText('Prepare the venue proposal', { exact: true }).waitFor()
      await take(page, width, 'history-list')
      await page.goto(`${adminUrl}/comms/tasks/new?${new URLSearchParams(data.reference)}`)
      await page.getByLabel('Next step', { exact: true }).fill('Prepare an action without a reminder')
      await page.getByLabel('New date', { exact: true }).fill('2027-11-06T10:00')
      await page.getByRole('checkbox', { name: 'Set a reminder', exact: true }).uncheck()
      await page.getByRole('button', { name: 'Add next step', exact: true }).click()
      await page.getByRole('heading', { name: 'Prepare an action without a reminder', exact: true }).waitFor()
      assert.equal(data.items.at(-1).task.remindAt, null)
      await page.getByText('Reminder: None', { exact: true }).waitFor()
      await take(page, width, 'saved-no-reminder')
      data.setPaging(true)
      await page.goto(`${adminUrl}/comms/tasks?assignee=all`)
      await page.getByRole('button', { name: 'Next page', exact: true }).waitFor()
      await take(page, width, 'empty-page-with-next')
      await page.getByRole('button', { name: 'Next page', exact: true }).click()
      await page.getByText('Confirm the group contact', { exact: true }).waitFor()
      await take(page, width, 'next-page-reachable')
      await page.reload()
      await page.getByText('Confirm the group contact', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Previous page', exact: true }).click()
      await page.getByRole('button', { name: 'Next page', exact: true }).waitFor()
      data.setPaging(false)
      data.setBell(true)
      await page.goto(`${adminUrl}/alerts`)
      await page.getByText('A task reminder is due', { exact: true }).waitFor()
      await take(page, width, 'reminder-alerts')
      const bellButton = page.getByRole('button', { name: 'Alerts, 1 unread', exact: true })
      if (await bellButton.isVisible()) {
        await bellButton.click()
        await page.getByRole('menu', { name: 'Alerts', exact: true }).waitFor()
        await take(page, width, 'reminder-bell')
        await page.keyboard.press('Escape')
      }
      await page.getByText('A task reminder is due', { exact: true }).click()
      await page.getByRole('heading', { name: 'Review the account next step', exact: true }).waitFor()
      assert.equal(new URL(page.url()).pathname, '/comms/tasks/44444444-aaaa-4444-8444-444444444444')
      await take(page, width, 'reminder-exact-task')
      data.setRefuse(true)
      await page.goto(`${adminUrl}/comms/tasks?state=open`)
      await page.getByText('Tasks could not be loaded.', { exact: false }).waitFor()
      await take(page, width, 'load-error')
      assert.deepEqual(errors, [])
      console.log(`passed ${width}: record doorway, create, separate reminder, reschedule, cancel without reason, Mine, overdue, assignee, done and history`)
    } catch (error) {
      await page.screenshot({ path: resolve(shots, `failure-${width}.png`), fullPage: true })
      console.error(JSON.stringify({ url: page.url(), errors, consoleErrors, network, text: (await page.locator('body').innerText()).slice(0, 5000) }))
      throw error
    } finally { await context.close() }
  }
} finally { await browser.close(); await admin.stop() }
