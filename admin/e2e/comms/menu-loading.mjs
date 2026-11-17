// The real Clients shell with held provider-facing HTTP reads; no live CRM data.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { CommsContactListResponseSchema } from '@nessie/schemas'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from './browser-context.mjs'
import { createCommsFixtures } from './fixtures.mjs'
import { strictClientsFixture, observeClientsPage, assertClientsProof } from './clients-proof.mjs'

const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'clients-loading')
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
const evidence = []
const barrier = () => {
  let release
  const promise = new Promise((resolve) => { release = resolve })
  return { promise, release }
}
const stagesPath = '/api/comms/overview/stages'
// Enough real list rows to prove a refresh notice is outside the scrolling list.
const longListRoute = (route, pathname, conversationId) => ({ fulfill: (options) => {
  const response = JSON.parse(options.body)
  if (!response.data) return route.fulfill(options)
  if (pathname === '/api/comms/conversations/stage-counts') {
    response.data.stages.find((stage) => stage.key === 'customer').count += 18
  } else if (pathname.endsWith('/counts')) {
    response.data.all += 18
    if ('unassigned' in response.data) response.data.unassigned += 18
  } else {
    const field = pathname === '/api/comms/contacts' ? 'rows' : 'conversations'
    const original = response.data[field]
    if (original.length === 0) return route.fulfill(options)
    const source = original.find((row) => row.id === conversationId) ?? original[0]
    response.data[field] = [...original, ...Array.from({ length: 18 }, (_, index) => ({
      ...source,
      ...(field === 'rows' ? { seed: `fixture-person-${index + 1}`, record: {
        ...source.record, displayName: `Fixture person ${index + 1}`,
        key: { ...source.record.key, recordId: `fixture-person-${index + 1}` },
      } }
        : { id: `88888888-8888-4888-8888-${String(index + 1).padStart(12, '0')}`,
          customerLabel: `Fixture sender ${index + 1}`, assignedUserId: null, assignedUserLabel: null }),
    }))]
    if (response.data.meta) response.data.meta.total = response.data[field].length
  }
  return route.fulfill({ ...options, body: JSON.stringify(response) })
} })
const noticeAboveScrolledList = async (page, scroller, notice) => {
  const scroll = await scroller.evaluate((node) => {
    node.scrollTop = node.scrollHeight
    return { top: node.scrollTop, height: node.scrollHeight, client: node.clientHeight }
  })
  assert(scroll.top > 0 && scroll.height > scroll.client, 'fixture did not create a scrollable list')
  const box = await notice.boundingBox()
  assert(box && box.y >= 0 && box.y + box.height <= page.viewportSize().height,
    'refresh notice was not visible after scrolling the long list')
}
try {
  const preflight = createCommsFixtures()
  for (const view of ['people', 'unlinked']) {
    await preflight.respond(longListRoute({ fulfill: (response) => {
      CommsContactListResponseSchema.parse(JSON.parse(response.body).data)
    } }, '/api/comms/contacts', preflight.ids.conversation), {
      method: () => 'GET', url: () => `${adminUrl}/api/comms/contacts?view=${view}`, postData: () => null,
    })
  }
  console.log('People and empty secondary-list fixture schema preflight passed')
  await warmAdmin(browser, '/comms')
  if (process.env.CLIENTS_PEOPLE_PREFLIGHT === '1') for (const width of [1280, 390]) {
    const proof = strictClientsFixture(createCommsFixtures())
    const { context, page } = await createCommsPage(browser, proof.fixture, width, 844)
    const errors = observeClientsPage(page)
    await context.route('**/api/comms/contacts?*', (route, request) => proof.fixture.respond(
      longListRoute(route, '/api/comms/contacts', proof.fixture.ids.conversation), request))
    try {
      await page.goto(`${adminUrl}/comms/customers?view=people`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('link', { name: 'Casey Morgan', exact: true }).waitFor()
      await page.getByRole('link', { name: 'Fixture person 18', exact: true }).waitFor()
      assertClientsProof(proof, errors)
      await page.screenshot({ path: join(shots, `people-doorway-${width}.png`), fullPage: true })
      console.log(`${width}px: People long-list doorway preflight passed; unknown=0; browser/React=0`)
    } finally { await context.close() }
  }
  for (const width of process.env.CLIENTS_PEOPLE_PREFLIGHT === '1' ? [] : [1280, 390]) {
    const menuRoute = width === 1280 ? '/comms/inbox?view=all' : '/comms'
    const proof = strictClientsFixture(createCommsFixtures())
    const { fixture } = proof
    const { context, page } = await createCommsPage(browser, fixture, width, 844, false, width === 390)
    const definitions = barrier()
    const counts = barrier()
    const refresh = barrier()
    let holdRefresh = false
    let failRefresh = false
    let failContacts = false
    let stageFailure = null
    let refreshStarted = false
    let summaryCalls = 0
    let definitionCalls = 0
    const errors = observeClientsPage(page)
    await context.route('**/api/**', async (route, request) => {
      const pathname = new URL(request.url()).pathname
      if (pathname === stagesPath) { definitionCalls += 1; await definitions.promise }
      if (pathname === stagesPath && stageFailure === 'unavailable') return route.fulfill({
        contentType: 'application/json', body: JSON.stringify({ data: { state: 'unavailable', provider: 'hubspot' } }),
      })
      if (pathname === stagesPath && stageFailure === 'denied') return route.fulfill({
        status: 403, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'FORBIDDEN', message: 'Fixture access revoked' } }),
      })
      if (pathname === '/api/comms/overview/lifecycle') { summaryCalls += 1; await counts.promise }
      if (pathname === '/api/comms/conversations/stage-counts') await counts.promise
      if (pathname === '/api/comms/conversations' && holdRefresh) {
        refreshStarted = true
        await refresh.promise
      }
      if ((pathname === stagesPath && stageFailure === 'http') || (pathname === '/api/comms/conversations' && failRefresh)
        || (pathname === '/api/comms/contacts' && failContacts)) return route.fulfill({
        status: 503, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'Fixture temporarily unavailable' } }),
      })
      return fixture.respond(request.method() === 'GET' && !new URL(request.url()).searchParams.has('stage')
        && ['/api/comms/contacts', '/api/comms/conversations', '/api/comms/contacts/counts',
          '/api/comms/conversations/counts', '/api/comms/conversations/stage-counts'].includes(pathname)
        ? longListRoute(route, pathname, fixture.ids.conversation) : route, request)
    })
    const shot = async (name) => {
      await page.waitForTimeout(300)
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'horizontal overflow')
      const file = `${name}-${width}.png`
      await page.screenshot({ path: join(shots, file), fullPage: true })
      evidence.push({ file, width, route: new URL(page.url()).pathname + new URL(page.url()).search })
    }
    try {
      await page.goto(`${adminUrl}${menuRoute}`, { waitUntil: 'domcontentloaded' })
      const menu = page.getByRole('navigation', { name: 'Clients', exact: true })
      const lifecycle = menu.getByRole('button', { name: 'Lifecycle', exact: true })
      await menu.getByRole('status').filter({ hasText: 'Loading lifecycle stages' }).waitFor()
      assert.equal(summaryCalls, 0, 'folded People must not start counted lifecycle reads')
      await menu.locator('a[href="/comms/inbox?view=all"]').waitFor()
      await shot('menu-cold-loading')
      definitions.release()
      const lead = menu.locator('a[href="/comms/inbox?view=all&stage=lead"]')
      await lead.waitFor()
      assert.equal(summaryCalls, 0, 'Inbox stage labels do not count CRM customers')
      await shot('menu-labels-counts-held')
      await lifecycle.click()
      await lead.waitFor({ state: 'detached' })
      await lifecycle.waitFor()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await lifecycle.waitFor()
      assert.equal(await lifecycle.getAttribute('aria-expanded'), 'false', 'reload lost folded lifecycle choice')
      const callsWhileFolded = definitionCalls
      await lifecycle.click()
      await lead.waitFor()
      assert(definitionCalls > callsWhileFolded, 'reopening a cold folded branch did not fetch definitions')
      const inbox = menu.getByRole('button', { name: 'Inbox', exact: true })
      await inbox.click()
      const callsBeforeParentReload = definitionCalls
      await page.reload({ waitUntil: 'domcontentloaded' })
      await inbox.waitFor()
      assert.equal(await inbox.getAttribute('aria-expanded'), 'false')
      await page.waitForTimeout(300)
      assert.equal(definitionCalls, callsBeforeParentReload, 'folded Inbox fetched its expanded Lifecycle child')
      await inbox.click()
      await lead.waitFor()
      const records = menu.getByRole('button', { name: 'Show lifecycle stages', exact: true })
      const firstSummary = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/comms/overview/lifecycle')
      await records.click()
      await firstSummary
      await menu.locator('a[href^="/comms/customers"][href*="stage=lead"]').waitFor()
      const contacts = menu.getByRole('button', { name: 'Contacts', exact: true })
      await contacts.click()
      const summariesBeforeReload = summaryCalls
      await page.reload({ waitUntil: 'domcontentloaded' })
      await contacts.waitFor()
      assert.equal(await contacts.getAttribute('aria-expanded'), 'false')
      await page.waitForTimeout(300)
      assert.equal(summaryCalls, summariesBeforeReload, 'folded Contacts fetched its expanded People child')
      await contacts.click()
      await menu.locator('a[href^="/comms/customers"][href*="stage=lead"]').waitFor()
      await shot('people-labels-counts-held')
      counts.release()
      await lead.click()
      await page.waitForURL((url) => url.searchParams.get('stage') === 'lead')
      await page.getByText('Morgan Ruiz', { exact: true }).waitFor()
      await page.waitForTimeout(300)
      assert(fixture.calls.some((call) => call.pathname === '/api/comms/conversations'
        && new URLSearchParams(call.search).get('stage') === 'lead'), 'the list request lost the selected stage')
      assert.equal(await page.locator(`a[href^="/comms/conversations/${fixture.ids.conversation}"]`).first().isVisible(), false,
        'the selected stage did not narrow the Inbox')
      await shot('inbox-stage-filter')
      await page.getByRole('button', { name: 'Remove filter: Stage: Lead', exact: true }).click()
      await page.waitForURL((url) => url.pathname === '/comms/inbox' && !url.searchParams.has('stage'))
      const row = page.locator(`a[href^="/comms/conversations/${fixture.ids.conversation}"]`).first()
      await row.waitFor()
      holdRefresh = true
      for (const started = Date.now(); !refreshStarted && Date.now() - started < 20_000;) await page.waitForTimeout(100)
      assert(refreshStarted, 'polling did not start a background list refresh')
      await row.waitFor()
      await shot('inbox-refresh-held')
      failRefresh = true
      refresh.release()
      holdRefresh = false
      const retry = page.getByRole('button', { name: 'Retry', exact: true })
      await retry.waitFor()
      await row.waitFor()
      const inboxNotice = page.getByText('Couldn’t refresh conversations. Showing the last loaded list.')
      await inboxNotice.waitFor()
      assert.equal(await page.getByText('Conversations could not be loaded.', { exact: true }).count(), 0)
      await noticeAboveScrolledList(page, page.locator('[data-phone-root-scroll]').filter({ has: row }), inboxNotice)
      await shot('inbox-transient-refresh-failed')
      failRefresh = false
      await retry.click()
      await retry.waitFor({ state: 'detached' })
      await row.click()
      await page.getByRole('textbox', { name: 'Reply', exact: true }).waitFor()
      await page.getByText('Please check').first().waitFor()
      await shot('conversation-open')
      stageFailure = 'http'
      await page.getByRole('button', { name: 'Assignee: Unassigned', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Assign to me', exact: true }).click()
      await page.getByRole('button', { name: 'Assignee: Alex Example', exact: true }).waitFor()
      if (width === 390) {
        await page.getByRole('button', { name: 'Clients', exact: true }).click()
        await page.waitForURL((url) => url.pathname === '/comms')
      }
      const stageAlert = menu.getByRole('alert').filter({ hasText: 'Couldn’t refresh stages.' }).first()
      await stageAlert.waitFor()
      await lead.waitFor()
      await shot('stage-http-refresh-failed')
      stageFailure = 'unavailable'
      await stageAlert.getByRole('button', { name: 'Retry', exact: true }).click()
      await stageAlert.waitFor()
      await lead.waitFor()
      await shot('stage-provider-refresh-unavailable')
      stageFailure = 'denied'
      await stageAlert.getByRole('button', { name: 'Retry', exact: true }).click()
      await lead.waitFor({ state: 'detached' })
      const deniedAlert = menu.getByRole('alert').filter({ hasText: 'You don’t have access to these stages.' }).first()
      await deniedAlert.waitFor()
      assert.equal(await menu.locator('a[href*="stage=lead"]').count(), 0)
      assert.equal(await menu.getByRole('button', { name: 'Retry', exact: true }).count(), 0)
      await shot('stage-access-denied')
      stageFailure = null
      await page.reload({ waitUntil: 'domcontentloaded' })
      await deniedAlert.waitFor({ state: 'detached' })
      await lead.waitFor()
      await menu.locator('a[href="/comms/customers?view=people"]').click()
      await page.waitForURL((url) => url.pathname === '/comms/customers')
      await page.getByRole('link', { name: 'Casey Morgan', exact: true }).waitFor()
      await shot('contacts-settled')
      failContacts = true
      await retry.waitFor()
      const contact = page.getByRole('link', { name: 'Casey Morgan', exact: true })
      await contact.waitFor()
      const contactsNotice = page.getByText('Couldn’t refresh contacts. Showing the last loaded list.')
      await contactsNotice.waitFor()
      assert.equal(await page.getByText('Could not load contacts.', { exact: true }).count(), 0)
      await noticeAboveScrolledList(page, page.locator('.admin-page-body').filter({ has: contact }), contactsNotice)
      await shot('contacts-transient-refresh-failed')
      failContacts = false
      await retry.click()
      await retry.waitFor({ state: 'detached' })
      assertClientsProof(proof, errors)
      console.log(`${width}px: loading, count-independent labels, persisted collapse/reopen, stable refresh and detail/Contacts passed`)
    } catch (error) {
      await page.screenshot({ path: join(shots, `failure-${width}.png`), fullPage: true })
      console.error((await page.locator('body').innerText()).slice(0, 4000), errors)
      throw error
    } finally {
      definitions.release(); counts.release(); refresh.release()
      await context.close()
    }
    // A provider refusal remains visibly retryable, never an empty stage list.
    const coldProof = strictClientsFixture(createCommsFixtures())
    const failure = coldProof.fixture
    const retryPage = await createCommsPage(browser, failure, width, 844, false, width === 390)
    const coldErrors = observeClientsPage(retryPage.page)
    let unavailable = true
    await retryPage.context.route('**/api/comms/overview/stages*', (route, request) => unavailable
      ? route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: { state: 'unavailable', provider: 'hubspot' } }) })
      : failure.respond(route, request))
    try {
      await retryPage.page.goto(`${adminUrl}${menuRoute}`, { waitUntil: 'domcontentloaded' })
      const menu = retryPage.page.getByRole('navigation', { name: 'Clients', exact: true })
      await menu.getByRole('alert').filter({ hasText: 'Lifecycle stages could not be loaded.' }).waitFor()
      const file = `stage-unavailable-${width}.png`
      await retryPage.page.screenshot({ path: join(shots, file), fullPage: true })
      evidence.push({ file, width, route: menuRoute })
      unavailable = false
      await menu.getByRole('button', { name: 'Retry', exact: true }).click()
      await menu.locator('a[href="/comms/inbox?view=all&stage=lead"]').waitFor()
      assert.equal(await menu.getByRole('alert').count(), 0)
      assertClientsProof(coldProof, coldErrors)
    } finally { await retryPage.context.close() }
  }
  await writeFile(join(shots, 'scenarios.json'), JSON.stringify(evidence, null, 2) + '\n')
} finally {
  await browser.close()
  await admin.stop()
}
console.log(`Screenshots: ${shots}`)
