#!/usr/bin/env node
// Manual browser journey against the real Clients UI with stateful, test-only HTTP responses.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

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
const keyOf = (target) => target
  ? Object.fromEntries(['kind', 'provider', 'objectId', 'recordId'].map((key) => [key, target[key]])) : null

const createFixture = (provider = 'hubspot', legacyMapping = false) => {
  const crm = createCrmFixture(provider)
  const assignments = new Map()
  const writes = []
  let revision = 1
  let conflictNext = false
  let canAct = true
  let statusOverride = null
  let authorityEnabled = true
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
  // As the service does: an address linked to a person gives its contact that person record link.
  const recordLink = () => {
    const person = identities().find((row) => row.assignment?.kind === 'person' && row.assignment.status === 'ready')
    if (!person) return null
    const key = { provider: 'hubspot', orgId: 'org-1', teamId: 'external-team', recordId: person.assignment.recordId }
    return { status: 'ready', id: '99999999-9999-4999-8999-999999999990', key, source: 'manual',
      record: { key, displayName: person.assignment.label, fetchedAt: now, emails: [], phones: [] },
      linkedAt: now, linkedBy: null }
  }
  return {
    ...crm, writes,
    conflictOnce: () => { conflictNext = true },
    setStanding: (value) => { canAct = value },
    setStatus: (value) => { statusOverride = value },
    setAuthority: (value) => { authorityEnabled = value },
    async respond(route, request) {
      const url = new URL(request.url())
      const path = url.pathname
      if (path === '/api/comms/crm-authorities' && !authorityEnabled) {
        return crm.respond({ fulfill: (answer) => {
          const body = JSON.parse(answer.body)
          body.data.authorities = []
          return route.fulfill({ ...answer, body: JSON.stringify(body) })
        } }, request)
      }
      if (legacyMapping && path.endsWith('/catalog') && path.startsWith('/api/comms/crm-profiles/')) {
        return crm.respond({ fulfill: (answer) => {
          const body = JSON.parse(answer.body)
          body.data.mapping = null
          body.data.objects = body.data.objects.map((object) => object.id === 'obj-person'
            ? { ...object, key: 'person' } : object)
          return route.fulfill({ ...answer, body: JSON.stringify(body) })
        } }, request)
      }
      if (path === `/api/comms/contacts/${crm.ids.contact}` && request.method() === 'GET') {
        return reply(route, { status: 'ready', contact: {
          id: crm.ids.contact, teamId: crm.ids.team, label: 'Casey Morgan', seed: crm.ids.contact,
          pictureUrl: null, providers: ['email', 'sms'], channels: identities().map((row) => ({
            provider: row.provider, senderKey: row.senderKey, handle: null, endpoints: row.endpoints,
          })), identityCount: 2, recordLink: recordLink(), lifecycle: null, email: 'casey@acme.example',
          phone: '+447700900123', openConversations: 1, hasOpenSuggestion: false,
          lastSeenAt: now, revision, canAct, suggestions: [], merges: [], identities: identities(),
        } })
      }
      if (path.startsWith(`/api/comms/contacts/${crm.ids.contact}/identities/`)
        && path.endsWith('/assignment') && request.method() === 'PUT') {
        const id = path.split('/')[6]
        const body = request.postDataJSON()
        writes.push({ id, body })
        // As the service does: a write read at an older revision is refused, never applied.
        if (conflictNext) { conflictNext = false; revision += 1; return reply(route, null, 409) }
        if (body.expectedRevision !== revision) return reply(route, null, 409)
        assert.deepEqual(body.expectedTarget, keyOf(assignments.get(id)))
        assert.equal(typeof body.requestId, 'string')
        const target = body.target ? {
          ...body.target,
          status: 'ready', label: body.target.kind === 'business'
            ? crm.records.businesses.displayName
            : body.target.kind === 'location' ? crm.records.locations.displayName : 'Casey Morgan',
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
        const person = {
          key: { provider, orgId: 'portal-123', teamId: 'portal-123', recordId: 'record-1' },
          displayName: 'Casey Morgan', companyLabel: 'Harbour Workshop', lifecycle: 'Customer',
          ownerLabel: 'Maya', sourceVersion: '2', fetchedAt: now, emails: [], phones: [],
        }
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
    `Identity link overflowed horizontally: ${name}`)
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

const identityRow = (page, key) => page.getByRole('listitem').filter({ hasText: key }).first()
const personPage = (fixture, recordId) => `/comms/customers/hubspot/${fixture.ids.team}/${recordId}`
const onPersonPage = async (page, fixture, recordId) => {
  await page.waitForURL((url) => url.pathname === personPage(fixture, recordId))
  await page.getByTestId('person-reach').waitFor()
}
const linkDialog = (page, address) => page.getByRole('dialog', { name: `Link ${address} to…` })
const search = (dialog) => dialog.getByRole('combobox', { name: 'Search people and businesses' })
const unlink = async (page, key) => {
  await page.getByRole('button', { name: `Actions for ${key}` }).click()
  await page.getByRole('menuitem', { name: 'Unlink' }).click()
}

const run = async () => {
  await mkdir(shots, { recursive: true })
  const admin = await startAdmin()
  const browser = withShellBoot(await chromium.launch(
    { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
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
      const emailRow = identityRow(page, 'casey@acme.example')
      await emailRow.getByRole('button', { name: 'Link', exact: true }).waitFor()
      await page.getByRole('heading', { name: 'Emails and numbers' }).waitFor()
      await emailRow.getByText('Not linked').waitFor()
      // Not in the CRM yet: the decision the contact's page is for, at its top.
      await page.getByText('Not in your CRM yet.', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Link to a person', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Create a person', exact: true }).waitFor()
      assert.equal(await page.getByRole('heading', { name: 'CRM record' }).count(), 0,
        'The contact page still draws a CRM record section')
      await capture(page, '01-contact-not-linked-desktop')
      await emailRow.getByRole('button', { name: 'Link', exact: true }).click()
      let dialog = linkDialog(page, 'casey@acme.example')
      await search(dialog).waitFor()
      assert.equal(await dialog.getByRole('button', { name: /New person/ }).count(), 0,
        'Creating is offered only once something is typed')
      await capture(page, '02-link-dialog-desktop')
      await search(dialog).fill('nobody')
      await dialog.getByText('No matching people, businesses or locations.').waitFor()
      await dialog.getByRole('button', { name: 'New person “nobody”' }).waitFor()
      await dialog.getByRole('button', { name: 'New business “nobody”' }).waitFor()
      await capture(page, '03-no-match-desktop')
      await search(dialog).fill('Harbour')
      await dialog.getByRole('option', { name: /Harbour Workshop.*Business/ }).waitFor()
      await capture(page, '04-results-desktop')
      await dialog.getByRole('option', { name: /Harbour Workshop.*Business/ }).click()
      await dialog.waitFor({ state: 'hidden' })
      await emailRow.getByText('Linked to Harbour Workshop').waitFor()
      assert.equal(fixture.writes.at(-1).id, fixture.ids.identity)
      assert.equal(fixture.writes.at(-1).body.target.kind, 'business')
      await capture(page, '05-business-linked-desktop')

      await page.goto(`${adminUrl}/comms/conversations/${fixture.ids.conversation}`)
      await page.getByRole('button', { name: 'Customer details' }).click()
      const panelLine = page.locator('p').filter({ hasText: 'casey@acme.example' })
        .filter({ hasText: 'Harbour Workshop' })
      await panelLine.getByRole('button', { name: 'Change' }).waitFor()
      assert.equal(await page.getByRole('link', { name: 'Open person', exact: true }).getAttribute('href'),
        `/comms/customers/${fixture.ids.contact}`, 'An unlinked customer opens the contact page')
      await capture(page, '06-conversation-doorway-desktop')
      await page.goto(`${adminUrl}/comms/businesses/hubspot/${fixture.ids.team}/record-1`)
      await page.getByText('Linked emails and numbers').waitFor()
      await page.getByText('casey@acme.example').waitFor()
      await capture(page, '07-business-reverse-lookup-desktop')
      await page.getByRole('link', { name: 'View contact', exact: true }).click()

      await page.getByRole('button', { name: 'Actions for casey@acme.example' }).click()
      await page.getByRole('menuitem', { name: 'Unlink' }).waitFor()
      await capture(page, '08-row-menu-desktop')
      await page.getByRole('menuitem', { name: 'Unlink' }).click()
      await emailRow.getByText('Not linked').waitFor()
      assert.equal(await page.getByRole('dialog').count(), 0, 'Unlink asks nothing')
      assert.equal(fixture.writes.at(-1).body.target, null)
      assert.equal(fixture.writes.at(-1).body.expectedTarget.kind, 'business')
      await capture(page, '09-unlinked-desktop')

      await emailRow.getByRole('button', { name: 'Link', exact: true }).click()
      dialog = linkDialog(page, 'casey@acme.example')
      await search(dialog).fill('New Workshop')
      await dialog.getByRole('button', { name: 'New business “New Workshop”' }).click()
      const create = page.getByRole('dialog', { name: 'Add business' })
      assert.equal(await create.getByLabel(/^Name\s*\*?$/).inputValue(), 'New Workshop',
        'The new record is prefilled with the search text')
      await capture(page, '10-create-business-desktop')
      await create.getByRole('button', { name: 'Create business' }).click()
      await create.waitFor({ state: 'hidden' })
      await emailRow.getByText('Linked to New Workshop').waitFor()
      // A created record is linked at once: the link dialog closes without another press.
      await linkDialog(page, 'casey@acme.example').waitFor({ state: 'hidden' })

      const phoneRow = identityRow(page, '+447700900123')
      await phoneRow.getByRole('button', { name: 'Link', exact: true }).click()
      dialog = linkDialog(page, '+447700900123')
      await search(dialog).fill('Casey')
      await dialog.getByRole('option', { name: /Casey Morgan/ }).waitFor()
      fixture.conflictOnce()
      await dialog.getByRole('option', { name: /Casey Morgan/ }).click()
      await dialog.getByRole('alert').getByText('This contact just changed. Try again.').waitFor()
      assert.equal(conflictResponses, 1, 'the stale link was refused once')
      assert(await dialog.getByRole('alert').evaluate((element) => element === document.activeElement))
      await capture(page, '11-conflict-desktop')
      await dialog.getByRole('option', { name: /Casey Morgan/ }).click()
      await dialog.waitFor({ state: 'hidden' })
      // Linked to a person, the contact is seen on the person's page.
      await onPersonPage(page, fixture, 'record-1')
      await page.getByRole('heading', { name: 'Casey Morgan', exact: true }).waitFor()
      const personRows = page.getByRole('list', { name: 'Emails and numbers' })
      await personRows.getByText('+447700900123', { exact: true }).waitFor()
      assert.equal(await personRows.getByText('casey@acme.example').count(), 0,
        'The person page lists an address linked to a business')
      await capture(page, '12-person-linked-desktop')
      await page.goto(`${adminUrl}/comms/conversations/${fixture.ids.conversation}`)
      await page.getByRole('button', { name: 'Customer details' }).click()
      // A linked customer opens the person page.
      await page.locator(`a[href="${personPage(fixture, 'record-1')}"]`, { hasText: 'Open person' }).waitFor()
      fixture.setStatus('restricted')
      await page.goto(`${adminUrl}/comms/customers/${fixture.ids.contact}`)
      await page.getByText('Linked record is unavailable to you').waitFor()
      await capture(page, '13-restricted-desktop')
      fixture.setStatus('unavailable')
      await page.reload()
      await page.getByText('Linked record is temporarily unavailable').waitFor()
      await capture(page, '14-unavailable-desktop')
      fixture.setStatus(null)
      fixture.setStanding(false)
      await page.reload()
      await onPersonPage(page, fixture, 'record-1')
      await phoneRow.getByRole('button', { name: 'Change', exact: true }).waitFor()
      assert(await phoneRow.getByRole('button', { name: 'Change', exact: true }).isDisabled())
      assert.match(await phoneRow.getByRole('button', { name: 'Change', exact: true }).getAttribute('title'),
        /^Only a manager of .+ can link addresses$/, 'The disabled Change says it is about linking')
      await capture(page, '15-no-standing-desktop')
      fixture.setStanding(true)
      await context.close()

      const mobile = await createCommsPage(browser, fixture, 390, 844)
      try {
        const mobilePhone = identityRow(mobile.page, '+447700900123')
        await mobile.page.goto(`${adminUrl}/comms/customers/${fixture.ids.contact}`)
        await onPersonPage(mobile.page, fixture, 'record-1')
        await mobilePhone.getByRole('button', { name: 'Change', exact: true }).waitFor()
        await capture(mobile.page, '16-person-mobile')
        await mobilePhone.getByRole('button', { name: 'Change', exact: true }).click()
        const mobileDialog = linkDialog(mobile.page, '+447700900123')
        await search(mobileDialog).waitFor()
        await capture(mobile.page, '17-link-dialog-mobile')
        await search(mobileDialog).fill('nobody')
        await mobileDialog.getByText('No matching people, businesses or locations.').waitFor()
        await capture(mobile.page, '18-no-match-mobile')
        await search(mobileDialog).fill('New Workshop')
        await mobileDialog.getByRole('option', { name: /New Workshop.*Business/ }).waitFor()
        await capture(mobile.page, '19-results-mobile')
        fixture.conflictOnce()
        await mobileDialog.getByRole('option', { name: /New Workshop.*Business/ }).click()
        await mobileDialog.getByRole('alert').getByText('This contact just changed. Try again.').waitFor()
        await capture(mobile.page, '20-conflict-mobile')
        await mobileDialog.getByRole('option', { name: /New Workshop.*Business/ }).click()
        await mobileDialog.waitFor({ state: 'hidden' })
        // Its last address linked elsewhere, the person is one nobody has reached.
        await mobile.page.getByText('No emails or numbers are linked to this person yet.').waitFor()
        await mobile.page.getByTestId('person-reach').getByText('Not reached yet').waitFor()
        await capture(mobile.page, '21-person-not-reached-mobile')
        await mobile.page.goto(`${adminUrl}/comms/customers/${fixture.ids.contact}`)
        await mobilePhone.getByText('Linked to New Workshop').waitFor()
        assert.equal(fixture.writes.at(-1).id, smsId)
        await capture(mobile.page, '21-business-linked-contact-mobile')
        await unlink(mobile.page, '+447700900123')
        await mobilePhone.getByText('Not linked').waitFor()
        await capture(mobile.page, '22-unlinked-mobile')
        fixture.setStatus('restricted')
        await mobile.page.reload()
        await mobile.page.getByText('Linked record is unavailable to you').waitFor()
        await capture(mobile.page, '23-restricted-mobile')
        fixture.setStatus('unavailable')
        await mobile.page.reload()
        await mobile.page.getByText('Linked record is temporarily unavailable').waitFor()
        await capture(mobile.page, '24-unavailable-mobile')
        fixture.setStatus(null)
        fixture.setStanding(false)
        await mobile.page.reload()
        assert(await identityRow(mobile.page, 'casey@acme.example')
          .getByRole('button', { name: 'Change', exact: true }).isDisabled())
        await capture(mobile.page, '25-no-standing-mobile')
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
        await identityRow(withoutCrm.page, 'casey@acme.example')
          .getByRole('button', { name: 'Link', exact: true }).click()
        await withoutCrm.page.getByText('This contact\'s team has no CRM yet.').waitFor()
        await capture(withoutCrm.page, '26-no-crm-desktop')
        await withoutCrm.page.setViewportSize({ width: 390, height: 844 })
        await capture(withoutCrm.page, '27-no-crm-mobile')
      } finally { await withoutCrm.context.close() }

      const legacy = createFixture('deepcrm', true)
      const legacyPage = await createCommsPage(browser, legacy, 1280, 900)
      try {
        await legacyPage.page.goto(`${adminUrl}/comms/customers/${legacy.ids.contact}`)
        await identityRow(legacyPage.page, 'casey@acme.example')
          .getByRole('button', { name: 'Link', exact: true }).click()
        const picker = linkDialog(legacyPage.page, 'casey@acme.example')
        await search(picker).fill('Casey')
        await picker.getByRole('option', { name: /Casey Morgan.*Person/ }).waitFor()
        assert.equal(await picker.getByText('Searching…').count(), 0,
          'a missing profile map must not strand a configured DeepCRM person search')
        await capture(legacyPage.page, '39-legacy-deepcrm-person-desktop')
        await legacyPage.page.setViewportSize({ width: 390, height: 844 })
        await search(picker).fill('Casey')
        await picker.getByRole('option', { name: /Casey Morgan.*Person/ }).waitFor()
        await capture(legacyPage.page, '40-legacy-deepcrm-person-mobile')
        await picker.getByRole('option', { name: /Casey Morgan.*Person/ }).click()
        await picker.waitFor({ state: 'hidden' })
        assert.equal(legacy.writes.length, 1)
        assert.deepEqual(legacy.writes[0].body.target, {
          kind: 'person', provider: 'deepcrm', objectId: 'obj-person', recordId: 'record-1',
        }, 'A legacy DeepCRM object key must resolve to its catalog ID before linking')
      } finally { await legacyPage.context.close() }

      const several = createFixture()
      const choosing = await createCommsPage(browser, several, 1280, 900)
      try {
        await choosing.page.goto(`${adminUrl}/comms/customers/${several.ids.contact}?link=1`)
        const chooser = choosing.page.getByRole('dialog', { name: 'Link an email or number' })
        await chooser.getByRole('button', { name: /\+447700900123/ }).waitFor()
        await capture(choosing.page, '28-choose-address-desktop')
        await chooser.getByRole('button', { name: /\+447700900123/ }).click()
        await search(linkDialog(choosing.page, '+447700900123')).waitFor()
        assert.equal(await linkDialog(choosing.page, '+447700900123').getByRole('button', { name: /Back/ }).count(), 0,
          'Closing is the way back')
      } finally { await choosing.context.close() }

      // Create a person: the CRM form named after the contact, then every address linked to it.
      const creating = createFixture()
      const creator = await createCommsPage(browser, creating, 1280, 900)
      try {
        await creator.page.goto(`${adminUrl}/comms/customers/${creating.ids.contact}`)
        await creator.page.getByRole('button', { name: 'Create a person', exact: true }).click()
        const create = creator.page.getByRole('dialog', { name: 'Create person' })
        await create.getByText('A new person in your CRM for Casey Morgan. Their emails and numbers are linked to them.').waitFor()
        assert.equal(await create.getByLabel(/^Name\s*\*?$/).inputValue(), 'Casey Morgan',
          'The new person is named after the contact')
        await capture(creator.page, '36-create-person-desktop')
        await create.getByRole('button', { name: 'Create person', exact: true }).click()
        await onPersonPage(creator.page, creating, 'created-business')
        assert.deepEqual(creating.writes.map((write) =>
          [write.id, write.body.target?.kind, write.body.target?.recordId]),
          [[creating.ids.identity, 'person', 'created-business'], [smsId, 'person', 'created-business']],
          'Each of the contact\'s addresses is linked to the new person once')
        const created = creator.page.getByRole('list', { name: 'Emails and numbers' })
        await created.getByText('casey@acme.example', { exact: true }).waitFor()
        await created.getByText('+447700900123', { exact: true }).waitFor()
        await capture(creator.page, '37-created-person-desktop')
        await creator.page.setViewportSize({ width: 390, height: 844 })
        await capture(creator.page, '38-created-person-mobile')
      } finally { await creator.context.close() }

      const shared = createFixture()
      const viewer = await createCommsPage(browser, shared, 1280, 900, false, true)
      const editor = await createCommsPage(browser, shared, 1280, 900, false, true)
      try {
        const viewerSocket = await connectActivity(viewer.page)
        const editorSocket = await connectActivity(editor.page)
        await Promise.all([viewer.page.goto(`${adminUrl}/comms/customers/${shared.ids.contact}`),
          editor.page.goto(`${adminUrl}/comms/customers/${shared.ids.contact}`)])
        await Promise.all([viewerSocket.connected, editorSocket.connected])
        await identityRow(viewer.page, 'casey@acme.example').getByRole('button', { name: 'Link', exact: true }).click()
        const viewerDialog = linkDialog(viewer.page, 'casey@acme.example')
        await search(viewerDialog).fill('Casey')
        await viewerDialog.getByRole('option', { name: /Casey Morgan/ }).waitFor()
        await identityRow(editor.page, 'casey@acme.example').getByRole('button', { name: 'Link', exact: true }).click()
        const editorDialog = linkDialog(editor.page, 'casey@acme.example')
        await search(editorDialog).fill('Harbour')
        await editorDialog.getByRole('option', { name: /Harbour Workshop.*Business/ }).click()
        await editorDialog.waitFor({ state: 'hidden' })
        viewerSocket.notify()
        await identityRow(viewer.page, 'casey@acme.example').getByText('Linked to Harbour Workshop').waitFor()
        await viewerDialog.getByRole('option', { name: /Casey Morgan/ }).click()
        await viewerDialog.getByRole('alert').getByText('This contact just changed. Try again.').waitFor()
        await capture(viewer.page, '29-live-change-while-linking-desktop')
        await viewerDialog.getByRole('option', { name: /Casey Morgan/ }).click()
        await viewerDialog.waitFor({ state: 'hidden' })
        assert.equal(shared.writes.at(-1).body.expectedTarget.kind, 'business',
          'The second press is judged against the link the other viewer made')
        await onPersonPage(viewer.page, shared, 'record-1')
        editorSocket.notify()
        // A live update that links the contact to a person carries the open page to them too.
        await onPersonPage(editor.page, shared, 'record-1')
        await identityRow(editor.page, 'casey@acme.example').getByRole('button', { name: 'Change', exact: true })
          .waitFor()
        await capture(editor.page, '30-live-change-while-viewing-desktop')
      } finally { await viewer.context.close(); await editor.context.close() }

      const place = createFixture()
      const placePage = await createCommsPage(browser, place, 1280, 900)
      try {
        const placeRow = identityRow(placePage.page, 'casey@acme.example')
        await placePage.page.goto(`${adminUrl}/comms/customers/${place.ids.contact}`)
        await placeRow.getByRole('button', { name: 'Link', exact: true }).click()
        let placeDialog = linkDialog(placePage.page, 'casey@acme.example')
        await search(placeDialog).fill('Office')
        await placeDialog.getByRole('option', { name: /Harbour Office.*Location/ }).waitFor()
        await placeDialog.getByRole('button', { name: 'New location “Office”' }).waitFor()
        await capture(placePage.page, '31-location-results-desktop')
        await placeDialog.getByRole('option', { name: /Harbour Office.*Location/ }).click()
        await placeDialog.waitFor({ state: 'hidden' })
        await placeRow.getByText('Linked to Harbour Office').waitFor()
        await capture(placePage.page, '32-location-linked-desktop')
        await placePage.page.getByRole('link', { name: 'Linked to Harbour Office' }).click()
        await placePage.page.getByText('Linked emails and numbers').waitFor()
        await placePage.page.getByRole('link', { name: 'View contact' }).waitFor()
        await capture(placePage.page, '33-location-reverse-desktop')
        await placePage.page.getByRole('link', { name: 'View contact' }).click()
        await placeRow.getByRole('button', { name: 'Change', exact: true }).click()
        placeDialog = linkDialog(placePage.page, 'casey@acme.example')
        await search(placeDialog).fill('Second Office')
        await placeDialog.getByRole('button', { name: 'New location “Second Office”' }).click()
        const addPlace = placePage.page.getByRole('dialog', { name: 'Add location' })
        assert.equal(await addPlace.getByLabel(/^Name\s*\*?$/).inputValue(), 'Second Office')
        await capture(placePage.page, '34-create-location-desktop')
        await addPlace.getByRole('button', { name: /Create/ }).click()
        await addPlace.waitFor({ state: 'hidden' })
        await placeRow.getByText('Linked to Second Office').waitFor()
        await placePage.page.setViewportSize({ width: 390, height: 844 })
        await capture(placePage.page, '35-location-linked-mobile')
      } finally { await placePage.context.close() }
      assert.deepEqual(errors.filter((message) =>
        !message.includes('the server responded with a status of 409 (Conflict)')), [])
      process.stdout.write(`Identity link browser journey passed; screenshots: ${shots}\n`)
    } catch (error) {
      await page.screenshot({ path: join(shots, 'failure.png'), fullPage: true }).catch(() => undefined)
      process.stderr.write(`Visible page: ${(await page.locator('body').innerText().catch(() => '')).slice(0, 2000)}\n`)
      process.stderr.write(`Browser errors: ${errors.join('\n')}\n`)
      throw error
    } finally { if (context.pages().length) await context.close() }
  } finally { await browser.close(); await admin.stop() }
}

run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })
