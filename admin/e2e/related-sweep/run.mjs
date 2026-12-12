// What is connected to a thing, on the screen where somebody is standing
// (`pnpm --filter @nessie/admin test:e2e:related-sweep`). Headless, against a real
// local API (local mode) and admin on this worktree's ports and a database of
// its own, at 1280 and 390 px. It checks the three placements of RelatedPanel:
//
// - a document lists the tickets that link it, opens one on its board, and Back returns;
// - a ticket lists the messages that present it ("Presented in"), pages with
//   Show more, never lists a room its reader is not in, and opens a message;
// - a customer lists the tickets from the conversations of the contacts linked to
//   the record (the DeepCRM record reads are stood in for by the crm-person
//   fixture, which has no CRM to reach; `GET /api/v1/messaging/related` is the real route).
//
// Screenshots go outside the checkout (RELATED_SWEEP_SHOTS_DIR) and are never committed.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, REPO_ROOT, VIEWPORTS, databaseUrl } from '../navigation/lib/config.mjs'
import { readBootstrapToken, startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { createPersonFixture } from '../crm-person/fixtures.mjs'

// The admin build that serves the CRM fixture screens (vite.config.ts); ordinary builds omit them.
process.env.NESSIE_CRM_PERSON_E2E_FIXTURE = '1'
process.env.NESSIE_DEEPCRM_TOOLS_E2E_FIXTURE = '1'

const shots = process.env.RELATED_SWEEP_SHOTS_DIR?.trim()
assert.ok(shots && isAbsolute(shots), 'Set RELATED_SWEEP_SHOTS_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, shots).startsWith('..'), 'RELATED_SWEEP_SHOTS_DIR must be outside the checkout')
assert.ok(databaseUrl(), 'Export DATABASE_URL for a database of its own first')
await mkdir(shots, { recursive: true })

const OWNER = { displayName: 'Related Owner', email: 'related-owner@example.test', password: 'related-owner-password' }

const request = async (path, { body, method = 'GET', token } = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    method,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text).data : null
}
const checks = []
const check = (name) => { checks.push(name); console.log(`  ok  ${name}`) }

const api = await startApi({ reuseExisting: false })
const admin = await startAdmin({ reuseExisting: false })
const prisma = new PrismaClient()
let browser
try {
  const bootstrapToken = readBootstrapToken(api)
  assert.ok(bootstrapToken, 'a fresh database offers first-time setup')
  const token = (await request('/api/auth/bootstrap', { body: { bootstrapToken, ...OWNER }, method: 'POST' })).token
  const me = await request('/api/auth/me', { token })
  const { organizationId, teamId } = me.context
  const projects = await request('/api/v1/tasks/projects', { token })
  const project = projects[0] ?? await request('/api/v1/tasks/projects', { body: { name: 'Related QA' }, method: 'POST', token })
  const projectId = project.id
  const owner = me.user.id
  const stamp = Date.now()

  // ── Seed ────────────────────────────────────────────────────────────────
  // Document with a wikilink page and a linking ticket.
  const space = await request('/api/v1/knowledge/spaces', { body: { name: `Related QA ${stamp}`, projectId },
    method: 'POST', token })
  const pagePath = `/api/v1/knowledge/spaces/${space.id}/pages`
  const about = await request(pagePath, { body: { title: 'About', body: '<p>About this project.</p>' }, method: 'POST', token })
  await request(pagePath, { body: { title: 'Related note', body: `<p><a data-kb-page-id="${about.id}">About</a></p>` },
    method: 'POST', token })
  const linking = await request('/api/v1/tasks', { body: { title: `Refresh the About page ${stamp}`, projectId }, method: 'POST', token })
  await request(`/api/v1/knowledge/tasks/${linking.id}/links`, { body: { pageId: about.id }, method: 'POST', token })

  // A ticket presented in nine readable messages (the panel's page is eight) and in a room its reader is not in.
  const presented = await request('/api/v1/tasks', { body: { title: `Ship the plan ${stamp}`, projectId }, method: 'POST', token })
  const room = await prisma.channel.create({ data: { label: `qa-${stamp}`, slug: `qa-${stamp}`, organizationId, projectId,
    teamId, type: 'standard', visibility: 'public' } })
  const thread = await prisma.thread.create({ data: { channelId: room.id, title: 'General' } })
  const present = async (threadId, content, minute) => {
    const metadata = { taskListPresentation: { schemaVersion: 1, taskIds: [presented.id] } }
    const message = await prisma.message.create({ data: { threadId, content, role: 'assistant', metadata,
      createdAt: new Date(Date.UTC(2026, 11, 1, 9, minute)) } })
    await prisma.entityLink.create({ data: { organizationId, linkType: 'message.presents', toKind: 'ticket',
      toId: presented.id, sourceKind: 'message', sourceId: message.id } })
    return message.id
  }
  for (let step = 1; step <= 9; step += 1) await present(thread.id, `Presented in reply ${step}`, step)
  const secretRoom = await prisma.channel.create({ data: { label: `secret-${stamp}`, slug: `secret-${stamp}`,
    organizationId, projectId, teamId, type: 'standard', visibility: 'private' } })
  const secretThread = await prisma.thread.create({ data: { channelId: secretRoom.id, title: 'Private' } })
  await present(secretThread.id, 'Hidden private presentation', 30)

  // A customer: a contact linked to the record, one conversation in a team inbox, two tickets from it.
  await prisma.teamMember.upsert({ where: { teamId_userId: { teamId, userId: owner } },
    create: { teamId, userId: owner, role: 'admin' }, update: {} })
  const authority = await prisma.commsCrmAuthority.create({ data: { organizationId, teamId, provider: 'deepcrm',
    connectionRef: 'related-qa' } })
  const contact = await prisma.commsContact.create({ data: { organizationId, teamId } })
  await prisma.commsContactRecordLink.create({ data: { contactId: contact.id, authorityId: authority.id,
    recordType: 'person', providerRecordId: 'record-1', source: 'manual' } })
  const identity = await prisma.commsContactIdentity.create({ data: { organizationId, teamId, contactId: contact.id,
    provider: 'email', senderKey: `casey-${stamp}@example.test`, firstSeenAt: new Date(), lastSeenAt: new Date() } })
  const endpoint = await prisma.commsEndpoint.create({ data: { organizationId, teamId, provider: 'email', audience: 'team',
    externalAccountId: `acct-${stamp}`, label: 'Team inbox', address: `team-${stamp}@clients.test` } })
  const stream = await prisma.commsStream.create({ data: { endpointId: endpoint.id, externalStreamId: randomUUID(),
    customerAddress: `casey-${stamp}@example.test`, identityId: identity.id } })
  const conversation = await prisma.commsConversation.create({ data: { organizationId, topic: 'Delivery question' } })
  await prisma.commsConversationStream.create({ data: { conversationId: conversation.id, streamId: stream.id } })
  const customerTickets = []
  for (const title of ['Replace the damaged chair', 'Send the updated invoice']) {
    const ticket = await request('/api/v1/tasks', { body: { title: `${title} ${stamp}`, projectId }, method: 'POST', token })
    await prisma.commsConversationTicket.create({ data: { organizationId, conversationId: conversation.id,
      taskId: ticket.id, createdAt: new Date(stamp + customerTickets.length * 1000) } })
    customerTickets.push(ticket)
  }
  check('seeded a document, a presented ticket, a hidden room and a customer')

  browser = await launchBrowser()
  for (const name of ['desktop', 'phone']) {
    const viewport = VIEWPORTS[name]
    const context = await browser.newContext({ viewport: { height: viewport.height, width: viewport.width },
      hasTouch: viewport.hasTouch })
    await context.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), token)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    const noOverflow = async (label) => assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name} ${label}: no overflow`)

    // ── Document → tickets ─────────────────────────────────────────────────
    await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${space.id}?view=tree&pageId=${about.id}`)
    await page.getByRole('heading', { name: 'About', exact: true }).last().waitFor()
    const links = page.getByTestId('document-backlinks')
    await links.getByRole('button', { name: 'Related note', exact: true }).waitFor()
    assert.equal(await page.getByText(/Linked from \(\d+\)/).count(), 0, 'no count on the page links')
    const documentGroup = page.getByTestId('related-document.tickets')
    const documentPill = documentGroup.getByTestId('related-card-ticket')
    await documentPill.filter({ hasText: linking.title }).waitFor()
    assert.equal(await documentGroup.getByRole('button', { name: /Show more/ }).count(), 0)
    assert.doesNotMatch(await documentGroup.innerText(), /\(\d+\)|\+\d/, 'no counts in the group')
    await noOverflow('document')
    await page.screenshot({ path: `${shots}/document-${name}.png`, fullPage: true })
    const documentUrl = page.url()
    await documentPill.filter({ hasText: linking.title }).click()
    await page.waitForURL((url) => url.pathname === `/projects/${projectId}/board`
      && url.searchParams.get('task') === linking.id)
    await page.goBack()
    await page.waitForURL(documentUrl)
    await page.getByRole('heading', { name: 'About', exact: true }).last().waitFor()
    check(`${name}: a document lists its linking ticket, opens it on its board and Back returns`)

    // ── Ticket → Presented in ──────────────────────────────────────────────
    await page.goto(`${ADMIN_URL}/projects/${projectId}/board?task=${presented.id}`)
    const presentedGroup = page.getByTestId('related-ticket.presented_in')
    await presentedGroup.getByTestId('related-card-message').first().waitFor()
    assert.equal(await presentedGroup.getByTestId('related-card-message').count(), 8, 'a page is eight messages')
    assert.equal(await presentedGroup.getByText('Hidden private presentation').count(), 0, 'a room the reader is not in is absent')
    assert.doesNotMatch(await presentedGroup.innerText(), /\(\d+\)|\+\d|\bof \d+\b/, 'no counts in the group')
    await noOverflow('ticket')
    await page.screenshot({ path: `${shots}/ticket-${name}.png`, fullPage: true })
    await presentedGroup.getByRole('button', { name: 'Show more messages', exact: true }).click()
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="related-ticket.presented_in"] [data-testid="related-card-message"]').length === 9)
    assert.equal(await presentedGroup.getByRole('button', { name: 'Show more messages', exact: true }).count(), 0, 'no more once the last is shown')
    assert.equal(await presentedGroup.getByText('Hidden private presentation').count(), 0)
    await presentedGroup.getByTestId('related-card-message').first().click()
    await page.waitForURL((url) => url.pathname.startsWith(`/channels/${room.id}`))
    check(`${name}: a ticket pages "Presented in", hides the private room and opens a message`)

    // ── Customer → tickets ─────────────────────────────────────────────────
    const fixture = createPersonFixture()
    const unhandled = []
    await prisma.commsCrmAuthority.update({ where: { id: authority.id }, data: { teamId } })
    const customerContext = await browser.newContext({ viewport: { height: viewport.height, width: viewport.width },
      hasTouch: viewport.hasTouch })
    await customerContext.addInitScript((value) => {
      localStorage.setItem('nessie.admin.token', value)
      class QuietWebSocket extends EventTarget { static OPEN = 1; readyState = 1; close() {} send() {} }
      window.WebSocket = QuietWebSocket
    }, token)
    // The CRM and the session around it are the fixture's; the related read is the real route.
    await customerContext.route('**/api/**', async (route, incoming) => {
      const path = new URL(incoming.url()).pathname
      if (path === '/api/v1/messaging/related') return route.continue()
      // A read the CRM fixture predates: no personal settings are set.
      if (path === '/api/v1/workflows/settings/scoped') return route.fulfill({ contentType: 'application/json',
        body: JSON.stringify({ data: { settings: [] } }) })
      // Nor has the record a watch.
      if (path.endsWith('/watch')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: null }) })
      try {
        return await fixture.respond(route, incoming)
      } catch (error) {
        // A read the fixture does not know is a missing one; the journey says which.
        unhandled.push(`${incoming.method()} ${path}`)
        return route.fulfill({ status: 404, contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'NOT_FOUND', message: String(error) } }) })
      }
    })
    const customerPage = await customerContext.newPage()
    customerPage.setDefaultTimeout(30_000)
    const customerErrors = []
    customerPage.on('pageerror', (error) => customerErrors.push(String(error)))
    customerPage.on('console', (message) => { if (message.type() === 'error') customerErrors.push(message.text()) })
    await customerPage.goto(`${ADMIN_URL}/comms/customers/deepcrm/${fixture.ids.team}/record-1`)
    try {
      await customerPage.getByRole('heading', { name: 'Casey Morgan', exact: true }).waitFor({ timeout: 90_000 })
    } catch (error) {
      await customerPage.screenshot({ path: `${shots}/customer-failure-${name}.png`, fullPage: true })
      console.error('customer page text:', (await customerPage.locator('body').innerText()).slice(0, 600))
      console.error('customer page errors:', customerErrors.slice(0, 8), 'unhandled fixture reads:', unhandled)
      throw error
    }
    const customerGroup = customerPage.getByTestId('related-crm_record.tickets')
    for (const ticket of customerTickets) {
      await customerGroup.getByTestId('related-card-ticket').filter({ hasText: ticket.title }).waitFor()
    }
    assert.equal(await customerGroup.getByTestId('related-card-ticket').count(), 2)
    assert.doesNotMatch(await customerGroup.innerText(), /\(\d+\)|\+\d/, 'no counts in the group')
    assert.equal(await customerPage.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
      `${name} customer: no overflow`)
    await customerPage.screenshot({ path: `${shots}/customer-${name}.png`, fullPage: true })
    check(`${name}: a customer lists the tickets from their linked conversations`)

    // ── An unreachable owner leaves the screen working ─────────────────────
    await customerPage.route('**/api/v1/messaging/related*', (route) => route.fulfill({ status: 500, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'INTERNAL', message: 'down' } }) }))
    await customerPage.reload()
    await customerPage.getByRole('heading', { name: 'Casey Morgan', exact: true }).waitFor()
    assert.equal(await customerPage.getByTestId('related-crm_record.tickets').count(), 0, 'a failed group draws nothing')
    await customerContext.close()
    assert.deepEqual(errors, [], 'no page errors')
    check(`${name}: a failed related read leaves the record page working`)
    await context.close()
  }
  console.log(`Related sweep browser journey passed (${checks.length} checks)`)
} finally {
  await browser?.close()
  await prisma.$disconnect()
  await stopProcess(admin)
  await stopProcess(api)
}
