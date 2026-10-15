#!/usr/bin/env node
// Manual browser journey against the real Clients UI with stateful, test-only HTTP responses.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

import { createCrmFixture } from '../crm-records/fixtures.mjs'
import { createCommsPage } from './page.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const shots = process.env.IDENTITY_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'clients-identity')
const now = '2026-10-15T10:00:00.000Z'
const smsId = 'ffffffff-ffff-4fff-8fff-fffffffffff2'
const reply = (route, data, status = 200) => route.fulfill({
  body: JSON.stringify(status === 200 ? { data } : { error: { code: 'CONTACT_CHANGED', message: 'Changed' } }),
  contentType: 'application/json', status,
})

const createFixture = () => {
  const crm = createCrmFixture('hubspot')
  const assignments = new Map()
  const writes = []
  let revision = 1
  let conflictNext = false
  let canAct = true
  let statusOverride = null
  let authorityEnabled = true
  let selectedTeam = crm.ids.team
  const identities = () => [
    { id: crm.ids.identity, provider: 'email', providerScope: '', senderKey: 'casey@acme.example',
      senderLabel: 'Casey Morgan', handle: null, endpoints: [{ id: crm.ids.endpoint, label: 'Support' }],
      firstSeenAt: now, lastSeenAt: now },
    { id: smsId, provider: 'sms', providerScope: '', senderKey: '+447700900123',
      senderLabel: null, handle: null, endpoints: [{ id: crm.ids.endpoint, label: 'Support' }],
      firstSeenAt: now, lastSeenAt: now },
  ].map((row) => ({ ...row, assignment: statusOverride && row.id === smsId
    ? { kind: 'business', provider: 'hubspot', recordId: 'record-1', objectId: '0-2',
      status: statusOverride, label: null }
    : assignments.get(row.id) ?? null }))
  const person = {
    key: { provider: 'hubspot', orgId: 'portal-123', teamId: 'portal-123', recordId: 'record-1' },
    displayName: 'Casey Morgan', companyLabel: 'Harbour Workshop', lifecycle: 'Customer',
    ownerLabel: 'Maya', sourceVersion: '2', fetchedAt: now, emails: [], phones: [],
  }
  return {
    ...crm, writes,
    conflictOnce: () => { conflictNext = true },
    setStanding: (value) => { canAct = value },
    setStatus: (value) => { statusOverride = value },
    setAuthority: (value) => { authorityEnabled = value },
    setSelectedTeam: (value) => { selectedTeam = value },
    async respond(route, request) {
      const url = new URL(request.url())
      const path = url.pathname
      if (path === '/api/auth/me' && selectedTeam !== crm.ids.team) {
        return crm.respond({ fulfill: (answer) => {
          const body = JSON.parse(answer.body)
          body.data.context.teamId = selectedTeam
          return route.fulfill({ ...answer, body: JSON.stringify(body) })
        } }, request)
      }
      if (path === '/api/comms/crm-authorities' && !authorityEnabled) {
        return crm.respond({ fulfill: (answer) => {
          const body = JSON.parse(answer.body)
          body.data.authorities = []
          return route.fulfill({ ...answer, body: JSON.stringify(body) })
        } }, request)
      }
      if (path === `/api/comms/contacts/${crm.ids.contact}` && request.method() === 'GET') {
        return reply(route, { status: 'ready', contact: {
          id: crm.ids.contact, teamId: crm.ids.team, label: 'Casey Morgan', seed: crm.ids.contact,
          pictureUrl: null, providers: ['email', 'sms'], channels: identities().map((row) => ({
            provider: row.provider, senderKey: row.senderKey, handle: null, endpoints: row.endpoints,
          })), identityCount: 2, recordLink: null, lifecycle: null, email: 'casey@acme.example',
          phone: '+447700900123', openConversations: 1, hasOpenSuggestion: false,
          lastSeenAt: now, revision, canAct, suggestions: [], merges: [], identities: identities(),
        } })
      }
      if (path.startsWith(`/api/comms/contacts/${crm.ids.contact}/identities/`)
        && path.endsWith('/assignment') && request.method() === 'PUT') {
        const id = path.split('/')[6]
        const body = request.postDataJSON()
        writes.push({ id, body })
        if (conflictNext) { conflictNext = false; revision += 1; return reply(route, null, 409) }
        assert.equal(body.expectedRevision, revision)
        assert.deepEqual(body.expectedTarget, assignments.get(id)
          ? Object.fromEntries(['kind', 'provider', 'objectId', 'recordId']
            .map((key) => [key, assignments.get(id)[key]])) : null)
        assert.equal(typeof body.requestId, 'string')
        const target = body.target ? {
          ...body.target,
          status: 'ready', label: body.target.kind === 'business'
            ? body.target.recordId === crm.records.businesses.id
              ? crm.records.businesses.displayName : 'Harbour Workshop'
            : 'Casey Morgan',
        } : null
        assignments.set(id, target)
        revision += 1
        return reply(route, { contactId: crm.ids.contact, identityId: id, revision, target })
      }
      if (path === '/api/comms/contact-assignments') {
        const kind = url.searchParams.get('kind')
        const recordId = url.searchParams.get('recordId')
        return reply(route, { identities: identities().filter((row) =>
          row.assignment?.kind === kind && row.assignment.recordId === recordId).map((row) => ({
          id: row.id, contactId: crm.ids.contact, provider: row.provider,
          senderKey: row.senderKey, senderLabel: row.senderLabel,
        })) })
      }
      if (path === '/api/comms/customers' && request.method() === 'GET') {
        const search = url.searchParams.get('query')?.toLowerCase() ?? ''
        return reply(route, { records: !search || ['casey', 'harbour'].some((word) => word.includes(search))
          ? [person] : [],
          scopes: [{ teamId: crm.ids.team, provider: 'hubspot', status: 'ready', nextCursor: null }],
          nextCursor: null })
      }
      if (path === '/api/comms/crm-records/businesses'
        && !crm.records.businesses.displayName.toLowerCase()
          .includes((url.searchParams.get('query') ?? '').toLowerCase())) {
        return reply(route, { records: [], scopes: [], nextCursor: null })
      }
      return crm.respond(route, request)
    },
  }
}

const capture = async (page, name) => {
  await page.waitForTimeout(350)
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    `Identity assignment overflowed horizontally: ${name}`)
  await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true })
}

const connectActivity = async (page) => {
  let socket
  let ready
  const connected = new Promise((resolve) => { ready = resolve })
  await page.routeWebSocket('**/api/activity*', (connection) => {
    socket = connection
    ready()
    connection.onMessage((raw) => {
      const frame = JSON.parse(String(raw))
      if (frame.type === 'set_subscriptions') connection.send(JSON.stringify({
        type: 'subscribed', scopes: frame.scopes, snapshot: { agents: [] },
      }))
    })
  })
  return {
    connected,
    notify: () => socket.send(JSON.stringify({ type: 'event', event: 'comms.contacts.updated',
      data: {}, ts: new Date().toISOString() })),
  }
}

const run = async () => {
  await mkdir(shots, { recursive: true })
  const admin = await startAdmin()
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    await warmAdmin(browser, '/comms/customers')
    const fixture = createFixture()
    const { context, page } = await createCommsPage(browser, fixture, 1280, 900)
    const errors = []
    let conflictResponses = 0
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('response', (response) => {
      if (response.status() === 409 && response.url().includes('/assignment')) conflictResponses += 1
    })
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    try {
      await page.goto(`${adminUrl}/comms/customers/${fixture.ids.contact}`)
      await page.getByRole('listitem').filter({ hasText: 'casey@acme.example' }).first()
        .getByRole('button', { name: 'Assign', exact: true }).waitFor()
      await page.getByText('Not assigned').first().waitFor()
      await capture(page, '01-contact-unassigned-desktop')
      const emailRow = page.getByRole('listitem').filter({ hasText: 'casey@acme.example' }).first()
      await emailRow.getByRole('button', { name: 'Assign', exact: true }).click()
      let dialog = page.getByRole('dialog', { name: 'Assign address or number' })
      await dialog.getByText('Only this address or number will change.').waitFor()
      await capture(page, '02-exact-address-review-desktop')
      await dialog.getByRole('combobox', { name: 'Find a person, business or location' }).fill('nobody')
      await dialog.getByText('No matching people, businesses or locations.').waitFor()
      await capture(page, '03-no-match-desktop')
      await dialog.getByRole('combobox', { name: 'Find a person, business or location' }).fill('Harbour')
      await dialog.getByRole('option', { name: /Harbour Workshop.*Business/ }).waitFor()
      await capture(page, '03b-business-options-desktop')
      await dialog.getByRole('option', { name: /Harbour Workshop.*Business/ }).click()
      await dialog.getByText('Assign casey@acme.example to Harbour Workshop?').waitFor()
      await capture(page, '04-business-confirm-desktop')
      await dialog.getByRole('button', { name: 'Assign to Harbour Workshop' }).click()
      await dialog.waitFor({ state: 'hidden' })
      await page.getByText('Business: Harbour Workshop').waitFor()
      assert.equal(fixture.writes.at(-1).id, fixture.ids.identity)
      await capture(page, '05-business-assigned-desktop')
      await page.goto(`${adminUrl}/comms/conversations/${fixture.ids.conversation}`)
      await page.getByRole('button', { name: 'Customer details' }).click()
      await page.getByText('Business: Harbour Workshop').waitFor()
      await capture(page, '05b-conversation-doorway-desktop')
      await page.goto(`${adminUrl}/comms/businesses/hubspot/${fixture.ids.team}/record-1`)
      await page.getByText('Assigned addresses and numbers').waitFor()
      await page.getByText('casey@acme.example').waitFor()
      await capture(page, '06-business-reverse-lookup-desktop')
      await page.getByRole('link', { name: 'View contact', exact: true }).click()
      await page.getByRole('listitem').filter({ hasText: 'casey@acme.example' })
        .getByRole('button', { name: 'Change', exact: true }).click()
      dialog = page.getByRole('dialog', { name: 'Assign address or number' })
      await dialog.getByRole('button', { name: 'Remove assignment' }).click()
      await dialog.getByText('Remove the assignment for casey@acme.example?').waitFor()
      await capture(page, '07-clear-confirm-desktop')
      await dialog.getByRole('button', { name: 'Remove assignment', exact: true }).last().click()
      await dialog.waitFor({ state: 'hidden' })
      await page.getByText('Not assigned').first().waitFor()
      await page.getByRole('listitem').filter({ hasText: 'casey@acme.example' })
        .getByRole('button', { name: 'Assign', exact: true }).click()
      await page.getByRole('dialog', { name: 'Assign address or number' })
        .getByRole('button', { name: 'Add business' }).click()
      const create = page.getByRole('dialog', { name: 'Add business' })
      await create.getByLabel(/^Name\s*\*?$/).fill('New Workshop')
      await capture(page, '07b-create-business-desktop')
      await create.getByRole('button', { name: 'Create business' }).click()
      dialog = page.getByRole('dialog', { name: 'Assign address or number' })
      await dialog.getByText('Assign casey@acme.example to New Workshop?').waitFor()
      await capture(page, '07c-new-business-review-desktop')
      await dialog.getByRole('button', { name: 'Assign to New Workshop' }).click()
      await dialog.waitFor({ state: 'hidden' })
      await page.getByText('Business: New Workshop').waitFor()
      await page.getByRole('listitem').filter({ hasText: '+447700900123' })
        .getByRole('button', { name: 'Assign', exact: true }).click()
      dialog = page.getByRole('dialog', { name: 'Assign address or number' })
      await dialog.getByRole('combobox', { name: 'Find a person, business or location' }).fill('Casey')
      await dialog.getByRole('option', { name: /Casey Morgan/ }).waitFor()
      await capture(page, '07d-person-options-desktop')
      await dialog.getByRole('option', { name: /Casey Morgan/ }).click()
      fixture.conflictOnce()
      await dialog.getByRole('button', { name: 'Assign to Casey Morgan' }).click()
      await dialog.getByRole('status').getByText(/contact changed/).waitFor()
      assert.equal(conflictResponses, 1, 'the stale assignment was refused once')
      assert(await dialog.getByRole('alert').evaluate((element) => element === document.activeElement))
      await dialog.getByRole('button', { name: 'Review current assignment' }).waitFor()
      assert.equal(await dialog.getByRole('button', { name: 'Assign to Casey Morgan' }).count(), 0)
      await capture(page, '08-conflict-desktop')
      await dialog.getByRole('button', { name: 'Review current assignment' }).click()
      await dialog.getByText('Assign +447700900123 to Casey Morgan?').waitFor()
      await dialog.getByRole('button', { name: 'Assign to Casey Morgan' }).click()
      await dialog.waitFor({ state: 'hidden' })
      await page.getByText('Person: Casey Morgan').waitFor()
      await capture(page, '09-person-assigned-desktop')
      fixture.setStatus('restricted')
      await page.reload()
      await page.getByText('Assigned record is unavailable to you').waitFor()
      await capture(page, '10-restricted-desktop')
      fixture.setStatus('unavailable')
      await page.reload()
      await page.getByText('Assigned record is temporarily unavailable').waitFor()
      await capture(page, '11-unavailable-desktop')
      fixture.setStatus(null)
      fixture.setStanding(false)
      await page.reload()
      await page.getByRole('listitem').filter({ hasText: '+447700900123' })
        .getByRole('button', { name: 'Change', exact: true }).waitFor()
      assert(await page.getByRole('listitem').filter({ hasText: '+447700900123' })
        .getByRole('button', { name: 'Change', exact: true }).isDisabled())
      await capture(page, '12-no-standing-desktop')
      fixture.setStanding(true)
      await context.close()
      const mobile = await createCommsPage(browser, fixture, 390, 844)
      try {
        await mobile.page.goto(`${adminUrl}/comms/customers/${fixture.ids.contact}`)
        await mobile.page.getByText('+447700900123').first().waitFor()
        await capture(mobile.page, '13-contact-mobile')
        await mobile.page.getByRole('listitem').filter({ hasText: '+447700900123' })
          .getByRole('button', { name: 'Change', exact: true }).click()
        const mobileDialog = mobile.page.getByRole('dialog', { name: 'Assign address or number' })
        await mobileDialog.getByText('Only this address or number will change.').waitFor()
        await capture(mobile.page, '14-assignment-mobile')
        const mobileSearch = mobileDialog.getByRole('combobox', { name: 'Find a person, business or location' })
        await mobileSearch.fill('nobody')
        await mobileDialog.getByText('No matching people, businesses or locations.').waitFor()
        await capture(mobile.page, '14b-no-match-mobile')
        await mobileSearch.fill('New Workshop')
        await mobileDialog.getByRole('option', { name: /New Workshop.*Business/ }).waitFor()
        await capture(mobile.page, '14bb-business-options-mobile')
        await mobileDialog.getByRole('option', { name: /New Workshop.*Business/ }).click()
        await mobileDialog.getByText('Assign +447700900123 to New Workshop?').waitFor()
        await capture(mobile.page, '14c-business-confirm-mobile')
        fixture.conflictOnce()
        await mobileDialog.getByRole('button', { name: 'Assign to New Workshop' }).click()
        await mobileDialog.getByRole('status').getByText(/contact changed/).waitFor()
        assert(await mobileDialog.getByRole('alert').evaluate((element) => element === document.activeElement))
        await capture(mobile.page, '14cc-conflict-mobile')
        await mobileDialog.getByRole('button', { name: 'Review current assignment' }).click()
        await mobileDialog.getByRole('button', { name: 'Assign to New Workshop' }).click()
        await mobileDialog.waitFor({ state: 'hidden' })
        await mobile.page.getByRole('listitem').filter({ hasText: '+447700900123' })
          .getByText('Business: New Workshop').waitFor()
        assert.equal(fixture.writes.at(-1).id, smsId)
        await capture(mobile.page, '14d-business-assigned-mobile')
        await mobile.page.getByRole('listitem').filter({ hasText: '+447700900123' })
          .getByRole('button', { name: 'Change', exact: true }).click()
        const clearMobileDialog = mobile.page.getByRole('dialog', { name: 'Assign address or number' })
        await clearMobileDialog.getByRole('button', { name: 'Remove assignment' }).click()
        await clearMobileDialog.getByText('Remove the assignment for +447700900123?').waitFor()
        await capture(mobile.page, '14dd-clear-confirm-mobile')
        await clearMobileDialog.getByRole('button', { name: 'Back' }).click()
        await clearMobileDialog.getByRole('button', { name: 'Close', exact: true }).click()
        await clearMobileDialog.waitFor({ state: 'hidden' })
        fixture.setStatus('restricted')
        await mobile.page.reload()
        await mobile.page.getByText('Assigned record is unavailable to you').waitFor()
        await capture(mobile.page, '14e-restricted-mobile')
        fixture.setStatus('unavailable')
        await mobile.page.reload()
        await mobile.page.getByText('Assigned record is temporarily unavailable').waitFor()
        await capture(mobile.page, '14f-unavailable-mobile')
        fixture.setStatus(null)
        fixture.setStanding(false)
        await mobile.page.reload()
        assert(await mobile.page.getByRole('listitem').filter({ hasText: '+447700900123' })
          .getByRole('button', { name: 'Change', exact: true }).isDisabled())
        await capture(mobile.page, '14g-no-standing-mobile')
        fixture.setStanding(true)
      } catch (error) {
        await mobile.page.screenshot({ path: join(shots, 'failure-mobile.png'), fullPage: true })
          .catch(() => undefined)
        throw error
      } finally { await mobile.context.close() }
      const noCrm = createFixture()
      noCrm.setAuthority(false)
      const withoutCrm = await createCommsPage(browser, noCrm, 1280, 900)
      try {
        await withoutCrm.page.goto(`${adminUrl}/comms/customers/${noCrm.ids.contact}`)
        await withoutCrm.page.getByRole('listitem').filter({ hasText: 'casey@acme.example' })
          .getByRole('button', { name: 'Assign', exact: true }).click()
        await withoutCrm.page.getByText('This contact\'s team has no CRM yet.').waitFor()
        await capture(withoutCrm.page, '15-no-crm-desktop')
        await withoutCrm.page.setViewportSize({ width: 390, height: 844 })
        await capture(withoutCrm.page, '15b-no-crm-mobile')
      } finally { await withoutCrm.context.close() }
      const shared = createFixture()
      const viewer = await createCommsPage(browser, shared, 1280, 900, false, true)
      const editor = await createCommsPage(browser, shared, 1280, 900, false, true)
      try {
        const viewerSocket = await connectActivity(viewer.page)
        const editorSocket = await connectActivity(editor.page)
        await Promise.all([viewer.page.goto(`${adminUrl}/comms/customers/${shared.ids.contact}`),
          editor.page.goto(`${adminUrl}/comms/customers/${shared.ids.contact}`)])
        await Promise.all([viewerSocket.connected, editorSocket.connected])
        await viewer.page.getByRole('listitem').filter({ hasText: 'casey@acme.example' })
          .getByRole('button', { name: 'Assign', exact: true }).click()
        const viewerDialog = viewer.page.getByRole('dialog', { name: 'Assign address or number' })
        await viewerDialog.getByRole('combobox', { name: 'Find a person, business or location' }).fill('Casey')
        await viewerDialog.getByRole('option', { name: /Casey Morgan/ }).click()
        await editor.page.getByRole('listitem').filter({ hasText: 'casey@acme.example' })
          .getByRole('button', { name: 'Assign', exact: true }).click()
        const editorDialog = editor.page.getByRole('dialog', { name: 'Assign address or number' })
        await editorDialog.getByRole('combobox', { name: 'Find a person, business or location' }).fill('Harbour')
        await editorDialog.getByRole('option', { name: /Harbour Workshop.*Business/ }).click()
        await editorDialog.getByRole('button', { name: 'Assign to Harbour Workshop' }).click()
        await editorDialog.waitFor({ state: 'hidden' })
        viewerSocket.notify()
        await viewerDialog.getByText('Business: Harbour Workshop').waitFor()
        await viewerDialog.getByRole('button', { name: 'Review current assignment' }).waitFor()
        await capture(viewer.page, '16-live-change-while-editing-desktop')
        await viewerDialog.getByRole('button', { name: 'Review current assignment' }).click()
        await viewerDialog.getByRole('button', { name: 'Assign to Casey Morgan' }).click()
        await viewerDialog.waitFor({ state: 'hidden' })
        editorSocket.notify()
        await editor.page.getByText('Person: Casey Morgan').waitFor()
        await capture(editor.page, '17-live-change-while-viewing-desktop')
      } finally { await viewer.context.close(); await editor.context.close() }
      const place = createFixture()
      const placePage = await createCommsPage(browser, place, 1280, 900)
      try {
        await placePage.page.goto(`${adminUrl}/comms/customers/${place.ids.contact}`)
        await placePage.page.getByRole('listitem').filter({ hasText: 'casey@acme.example' })
          .getByRole('button', { name: 'Assign', exact: true }).click()
        let placeDialog = placePage.page.getByRole('dialog', { name: 'Assign address or number' })
        await placeDialog.getByRole('combobox', { name: 'Find a person, business or location' }).fill('Office')
        await placeDialog.getByRole('option', { name: /Harbour Office.*Location/ }).click()
        await capture(placePage.page, '18-location-review-desktop')
        await placeDialog.getByRole('button', { name: 'Assign to Harbour Office' }).click()
        await placeDialog.waitFor({ state: 'hidden' })
        await placePage.page.getByText('Location: Harbour Office').waitFor()
        await capture(placePage.page, '19-location-assigned-desktop')
        await placePage.page.getByRole('link', { name: 'Location: Harbour Office' }).click()
        await placePage.page.getByText('Assigned addresses and numbers').waitFor()
        await placePage.page.getByRole('link', { name: 'View contact' }).waitFor()
        await capture(placePage.page, '20-location-reverse-desktop')
        await placePage.page.getByRole('link', { name: 'View contact' }).click()
        await placePage.page.getByRole('listitem').filter({ hasText: 'casey@acme.example' })
          .getByRole('button', { name: 'Change', exact: true }).click()
        placeDialog = placePage.page.getByRole('dialog', { name: 'Assign address or number' })
        await placeDialog.getByRole('button', { name: 'Add location' }).click()
        const addPlace = placePage.page.getByRole('dialog', { name: 'Add location' })
        await addPlace.getByLabel(/^Name\s*\*?$/).fill('Second Office')
        await capture(placePage.page, '21-create-location-desktop')
        await addPlace.getByRole('button', { name: /Create/ }).click()
        placeDialog = placePage.page.getByRole('dialog', { name: 'Assign address or number' })
        await placeDialog.getByText('Assign casey@acme.example to Second Office?').waitFor()
        await capture(placePage.page, '22-new-location-review-desktop')
        await placeDialog.getByRole('button', { name: 'Assign to Second Office' }).click()
        await placeDialog.waitFor({ state: 'hidden' })
        await placePage.page.getByText('Location: Second Office').waitFor()
        await placePage.page.setViewportSize({ width: 390, height: 844 })
        await capture(placePage.page, '23-location-assigned-mobile')
      } finally { await placePage.context.close() }
      assert.deepEqual(errors.filter((message) =>
        !message.includes('the server responded with a status of 409 (Conflict)')), [])
      process.stdout.write(`Identity assignment browser journey passed; screenshots: ${shots}\n`)
    } catch (error) {
      await page.screenshot({ path: join(shots, 'failure.png'), fullPage: true }).catch(() => undefined)
      process.stderr.write(`Visible page: ${(await page.locator('body').innerText().catch(() => '')).slice(0, 2000)}\n`)
      process.stderr.write(`Browser errors: ${errors.join('\n')}\n`)
      throw error
    } finally { if (context.pages().length) await context.close() }
  } finally { await browser.close(); await admin.stop() }
}

run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })
