import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createCommsFixtures } from '../comms/fixtures.mjs'
import { createCommsPage } from '../comms/page.mjs'

const output = process.env.CLIENTS_DIRECTORY_EVIDENCE_DIR
if (!output) throw new Error('Set CLIENTS_DIRECTORY_EVIDENCE_DIR outside the worktree')
const before = process.env.CLIENTS_DIRECTORY_BASELINE === '1'
const phase = before ? 'before' : 'after'
const id = (n) => `84000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const at = '2026-10-22T12:00:00.000Z'
const results = []
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const [device, width, height] of [['desktop', 1280, 800], ['phone', 390, 844]]) {
    const base = createCommsFixtures()
    const sockets = new Set()
    const reads = []
    const state = {
      lists: [{ id: id(1), name: 'Workshop guests', count: 0, consentRequired: false, createdAt: at }],
      endpoint: { id: base.ids.endpoint, teamId: base.ids.team, label: 'Support', address: 'support@example.test',
        provider: 'email', status: 'active', mailboxConnectionId: id(2), canRead: true, canReply: true, canManage: true,
        canSync: true, historyComplete: true, historyTruncated: false, activatedAt: at, health: 'healthy',
        syncHealthCode: 'healthy', lastSyncAttemptAt: at, lastSyncedAt: at },
      mail: { id: id(2), source: 'mailbox', label: 'Operations inbox', address: 'inbox@example.test',
        scope: 'personal', status: 'active', canRead: true, canCompose: true, canSend: true },
      configured: true,
      available: [{ id: id(7), label: 'Shared enquiries', address: 'enquiries@example.test', teamId: base.ids.team }],
      stages: [{ key: 'lead', label: 'Lead' }, { key: 'customer', label: 'Customer' }],
    }
    const fixture = { ...base, async respond(route, request) {
      const path = new URL(request.url()).pathname
      reads.push(path)
      const json = (data) => route.fulfill({ json: { data } })
      const missing = () => route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Missing' } } })
      if (path === '/api/v1/comms/contact-lists') return json({ lists: state.lists })
      if (path.startsWith('/api/v1/comms/contact-lists/')) {
        const row = state.lists.find((row) => path.endsWith(row.id))
        return row ? json(row) : missing()
      }
      if (path === '/api/v1/comms/endpoints') return json({ endpoints: [state.endpoint], availableMailboxes: state.available })
      if (path === `/api/v1/comms/endpoints/${state.endpoint.id}`) return json(state.endpoint)
      if (path === `/api/v1/comms/mail/accounts/mailbox/${id(7)}`) return json({
        account: { ...state.mail, id: id(7), label: state.available[0]?.label ?? 'Shared enquiries', scope: 'shared' },
        availableMailbox: state.available[0] ?? null })
      if (path === '/api/v1/comms/mail/accounts') return json([state.mail])
      if (path === `/api/v1/comms/mail/accounts/mailbox/${state.mail.id}`) return json({ account: state.mail, availableMailbox: null })
      if (path.startsWith(`/api/v1/comms/mail/accounts/mailbox/${state.mail.id}/threads`)) return json({ items: [] })
      const stages = state.configured
        ? { state: 'ready', teamId: base.ids.team, provider: 'hubspot', stages: state.stages }
        : { state: 'not_configured' }
      if (path === '/api/v1/comms/overview/stages') return json(stages)
      if (path === `/api/v1/comms/overview/stages/${base.ids.team}`) return json({ authority: state.configured ? {
        teamId: base.ids.team, externalOrgId: null, externalTeamId: null, provider: 'hubspot',
        providerAccountId: null, objectType: null, displayNameAttribute: null, emailAttribute: null,
        phoneAttribute: null } : null, stages })
      if (path === '/api/v1/comms/overview/lifecycle') return json({ ...stages, total: 30,
        stages: state.stages.map((row, index) => ({ ...row, count: index ? 12 : 18 })) })
      return base.respond(route, request)
    } }
    const { page, context } = await createCommsPage(browser, fixture, width, height, false, true)
    await page.routeWebSocket('**/api/v1/messaging/activity*', (socket) => {
      sockets.add(socket)
      socket.onMessage((raw) => {
        const message = JSON.parse(String(raw))
        if (message.type === 'set_subscriptions') socket.send(JSON.stringify({ type: 'subscribed',
          scopes: message.scopes, snapshot: { agents: [] } }))
        if (message.type === 'ping') socket.send(JSON.stringify({ type: 'pong', ts: at }))
      })
      socket.onClose(() => sockets.delete(socket))
    })
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    const capture = (screen) => page.screenshot({ path: resolve(output, `${phase}-${device}-${screen}.png`) })
    const captureMenu = async (screen) => {
      const nav = page.getByRole('navigation', { name: 'Clients', exact: true })
      for (const [part, name] of [['accounts', before ? 'Support' : state.endpoint.label],
        ['lists', before ? 'Workshop guests' : state.lists[0].name],
        ['mailboxes', before ? 'Operations inbox' : state.mail.label]]) {
        await nav.getByText(name, { exact: true }).first().scrollIntoViewIfNeeded()
        await capture(`${screen}-${part}`)
      }
    }
    const publish = (data) => {
      for (const socket of sockets) socket.send(JSON.stringify({
        type: 'event', event: 'directory.updated', data, ts: at,
      }))
    }
    const expected = async (oldName, newName, surface = page) => {
      await surface.getByText(before ? oldName : newName, { exact: true }).filter({ visible: true }).first().waitFor()
    }
    const idle = async () => {
      await page.waitForFunction(() => document.querySelector('[data-shell-section]') || document.querySelector('main'))
      await page.waitForTimeout(400)
    }
    try {
      // The shared Clients menu on desktop and the Clients tab on a phone.
      await page.goto(`${ADMIN_URL}/comms`, { waitUntil: 'domcontentloaded' })
      await idle()
      if (device === 'phone') {
        const clients = page.getByRole('link', { name: 'Clients', exact: true })
        if (await clients.isVisible()) await clients.click()
      }
      await page.getByText('Workshop guests', { exact: true }).first().waitFor()
      await captureMenu('menu-initial')
      const collections = new Set(['/api/v1/comms/contact-lists', '/api/v1/comms/endpoints', '/api/v1/comms/mail/accounts'])
      const menuCollections = reads.filter((path) => collections.has(path)).length
      state.lists[0].name = 'Spring guests'
      state.endpoint.label = 'Customer care'
      state.mail.label = 'Personal inbox'
      publish({ kind: 'contact-list', id: id(1) })
      publish({ kind: 'comms-endpoint', id: state.endpoint.id })
      publish({ kind: 'connected-mail-account', id: state.mail.id, source: 'mailbox' })
      await expected('Workshop guests', 'Spring guests')
      await captureMenu('menu-renamed')
      if (!before) assert.equal(reads.filter((path) => collections.has(path)).length,
        menuCollections, 'a metadata hint refetched a collection')
      state.lists.push({ ...state.lists[0], id: id(4), name: 'New arrivals' })
      publish({ kind: 'contact-list', id: id(4) })
      if (!before) await page.getByText('New arrivals', { exact: true }).first().waitFor()
      await capture('menu-added')
      state.lists = state.lists.filter((row) => row.id !== id(4))
      publish({ kind: 'contact-list', id: id(4) })
      if (!before) await page.getByText('New arrivals', { exact: true }).first().waitFor({ state: 'hidden' })
      await capture('menu-removed')
      await page.goto(`${ADMIN_URL}/comms/customers?view=people&list=${id(1)}`, { waitUntil: 'domcontentloaded' })
      await idle()
      await expected('Spring guests', 'Spring guests', page.getByRole('main'))
      await capture('contact-list-initial')
      state.lists[0].name = 'Summer guests'
      publish({ kind: 'contact-list', id: id(1) })
      await expected('Spring guests', 'Summer guests', page.getByRole('main'))
      await capture('contact-list-renamed')
      await page.goto(`${ADMIN_URL}/mail`, { waitUntil: 'domcontentloaded' })
      await idle()
      await expected('Personal inbox', 'Personal inbox', page.getByRole('main'))
      await capture('mailboxes-list-initial')
      state.mail.label = 'Staff inbox'
      publish({ kind: 'connected-mail-account', id: state.mail.id, source: 'mailbox' })
      await expected('Personal inbox', 'Staff inbox', page.getByRole('main'))
      await capture('mailboxes-list-renamed')
      await page.goto(`${ADMIN_URL}/mail/mailbox/${state.mail.id}`, { waitUntil: 'domcontentloaded' })
      await idle()
      await expected('Staff inbox', 'Staff inbox', page.getByRole('main'))
      await capture('mailbox-initial')
      state.mail.label = 'Research inbox'
      publish({ kind: 'connected-mail-account', id: state.mail.id, source: 'mailbox' })
      await expected('Staff inbox', 'Research inbox', page.getByRole('main'))
      await capture('mailbox-renamed')
      await page.goto(`${ADMIN_URL}/comms/accounts`, { waitUntil: 'domcontentloaded' })
      await idle()
      await expected('Customer care', 'Customer care', page.getByRole('main'))
      await capture('channels-initial')
      const main = page.getByRole('main')
      const add = main.getByRole('button', { name: 'Add channel', exact: true })
      const more = main.getByRole('button', { name: 'More', exact: true })
      await add.or(more).first().waitFor()
      if (await add.count()) await add.first().click()
      else {
        await more.click()
        await page.getByRole('menuitem', { name: 'Add channel', exact: true }).click()
      }
      const dialog = page.getByRole('dialog', { name: 'Add a channel' })
      await dialog.waitFor()
      await capture('add-channel-catalogue')
      await dialog.getByTestId('add-channel-mailbox').click()
      const selector = dialog.getByRole('combobox', { name: 'Mailbox', exact: true })
      await selector.selectOption(id(7))
      await selector.scrollIntoViewIfNeeded()
      await capture('add-channel-mailbox-initial')
      state.available[0].label = 'Team enquiries'
      publish({ kind: 'connected-mail-account', id: id(7), source: 'mailbox' })
      await selector.getByRole('option', { name: new RegExp(before ? 'Shared enquiries' : 'Team enquiries') }).waitFor({ state: 'attached' })
      await selector.scrollIntoViewIfNeeded()
      await capture('add-channel-mailbox-renamed')
      state.available = []
      publish({ kind: 'connected-mail-account', id: id(7), source: 'mailbox' })
      if (!before) await selector.waitFor({ state: 'hidden' })
      if (before) await selector.scrollIntoViewIfNeeded()
      else await dialog.getByTestId('add-channel-mailbox').scrollIntoViewIfNeeded()
      await capture('add-channel-mailbox-enrolled-elsewhere')
      await page.keyboard.press('Escape')
      await page.goto(`${ADMIN_URL}/comms/dashboard`, { waitUntil: 'domcontentloaded' })
      await idle()
      await expected('Lead', 'Lead', page.getByRole('main'))
      await capture('lifecycle-initial')
      state.stages[0].label = 'Prospect'
      state.stages.push({ key: 'new', label: 'Qualified' })
      publish({ kind: 'crm-stages', id: base.ids.team })
      await expected('Lead', 'Prospect', page.getByRole('main'))
      await capture('lifecycle-renamed-added')
      await page.goto(`${ADMIN_URL}/comms/inbox?stage=customer`, { waitUntil: 'domcontentloaded' })
      await page.getByTitle('Lifecycle stage: Customer', { exact: true }).first().waitFor()
      await capture('inbox-stage-initial')
      state.stages[1].label = 'Partner'
      publish({ kind: 'crm-stages', id: base.ids.team })
      await page.getByTitle(`Lifecycle stage: ${before ? 'Customer' : 'Partner'}`, { exact: true }).first().waitFor()
      await capture('inbox-stage-renamed')
      state.configured = false
      publish({ kind: 'crm-stages', id: base.ids.team })
      if (!before) await page.getByTitle('Lifecycle stage: Partner', { exact: true }).first().waitFor({ state: 'hidden' })
      await capture('inbox-stage-authority-removed')
      results.push({ device, phase, errors, reads })
      assert.deepEqual(errors, [])
    } finally { await context.close() }
  }
  await writeFile(resolve(output, `${phase}-results.json`), JSON.stringify(results, null, 2))
  console.log(JSON.stringify({ phase, output, devices: results.map((row) => row.device) }))
} finally { await browser.close(); await stopProcess(server) }
