#!/usr/bin/env node
// A routed conversation journey with stateful, test-only CRM suggestion responses.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsFixtures } from './fixtures.mjs'
import { contactCrmCatalog } from './contact-crm.mjs'
import { createCommsPage } from './page.mjs'

const shots = process.env.CRM_SUGGESTION_SHOTS_DIR
  || join(homedir(), '.nessie', 'testing', 'clients-crm-suggestions')
const jessicaId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const ccId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const phoneId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'
const addressId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4'
const freshAddressId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5'
const knownPhoneId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6'
const businessId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7'
const now = '2026-10-15T10:00:00.000Z'

const reply = (route, data) => route.fulfill({ contentType: 'application/json',
  body: JSON.stringify({ data }) })

const createFixture = () => {
  const base = createCommsFixtures()
  const writes = []
  let confirmNext = false
  let failRetry = false
  let reviewStatus = 'done'
  const suggestions = new Map([
    [jessicaId, { id: jessicaId, messageId: base.ids.inbound, kind: 'person',
      displayName: 'Jessica', companyName: 'Harbour Holdings', businessRecordId: 'business-1',
      sourceKind: 'message', sourceText: 'We are going to include my colleague Jessica if it goes sideways.',
      values: { name: 'Jessica' }, status: 'open', canAct: true, canAlways: false,
      canCancel: true, actionReason: null, autoCreateEnabled: false, createdAutomatically: false }],
    [ccId, { id: ccId, messageId: base.ids.inbound, kind: 'person',
      displayName: 'maya@harbour.example', companyName: null, businessRecordId: null,
      sourceKind: 'cc', sourceText: 'maya@harbour.example',
      values: { email: 'maya@harbour.example' }, status: 'open',
      canAct: true, canAlways: false, canCancel: true, actionReason: 'needs_name',
      autoCreateEnabled: false, createdAutomatically: false }],
    [phoneId, { id: phoneId, messageId: base.ids.inbound, kind: 'contact_point',
      displayName: '+44 7700 900123', companyName: 'Harbour Holdings', businessRecordId: 'business-1',
      sourceKind: 'message', sourceText: 'You can also call me on +44 7700 900123.',
      values: { phone: '+44 7700 900123' }, status: 'open', canAct: false,
      canAlways: false, canCancel: true, actionReason: 'needs_target',
      autoCreateEnabled: false, createdAutomatically: false }],
    [knownPhoneId, { id: knownPhoneId, messageId: base.ids.inbound, kind: 'contact_point',
      displayName: '+44 7700 900456', companyName: null, businessRecordId: null,
      targetKind: 'person', targetRecordId: 'person-1', targetDisplayName: 'Casey Morgan',
      sourceKind: 'message', sourceText: 'Casey can be reached on +44 7700 900456.',
      values: { phone: '+44 7700 900456' }, status: 'open', canAct: true,
      canAlways: false, canCancel: true, actionReason: null,
      autoCreateEnabled: false, createdAutomatically: false }],
    [addressId, { id: addressId, messageId: base.ids.inbound, kind: 'location',
      displayName: '18 Market Street, Bristol', companyName: 'Harbour Holdings',
      businessRecordId: 'business-1', sourceKind: 'message',
      sourceText: 'Our Bristol office is at 18 Market Street, Bristol.',
      values: { address: { line1: '18 Market Street', city: 'Bristol', country: 'UK' } },
      status: 'open', canAct: true, canAlways: false, canCancel: true, actionReason: null,
      autoCreateEnabled: false, createdAutomatically: false }],
    [businessId, { id: businessId, messageId: base.ids.inbound, kind: 'business',
      displayName: 'Harbour Expansion Ltd', companyName: null, businessRecordId: null,
      sourceKind: 'message', sourceText: 'We opened Harbour Expansion Ltd.',
      values: { name: 'Harbour Expansion Ltd' }, status: 'open', canAct: true,
      canAlways: false, canCancel: true, actionReason: null,
      autoCreateEnabled: false, createdAutomatically: false }],
  ].map(([id, row]) => [id, { targetKind: null, targetRecordId: null,
    targetDisplayName: null, ...row }]))
  const initialPhone = suggestions.get(phoneId)
  return {
    base, writes, suggestions,
    confirmOnce: () => { confirmNext = true },
    failRetryOnce: () => { failRetry = true },
    reopenPhone: () => { suggestions.set(phoneId, { ...initialPhone }) },
    setReviewStatus: (value) => { reviewStatus = value },
    async respond(route, request) {
      const path = new URL(request.url()).pathname
      const url = new URL(request.url())
      const method = request.method()
      if (path.startsWith('/api/comms/crm-profiles/') && path.endsWith('/catalog')) {
        const catalog = contactCrmCatalog(base.ids.team)
        return reply(route, { ...catalog,
          objects: [...catalog.objects, { id: '0-2', key: 'businesses', label: 'Businesses', nameField: 'name' }],
          mapping: { ...catalog.mapping, objects: { ...catalog.mapping.objects, business: '0-2' } } })
      }
      if (path === '/api/comms/crm-records/objects' && method === 'GET') {
        const objectId = url.searchParams.get('objectId')
        const records = objectId === '0-2'
          ? [{ id: 'business-1', displayName: 'Harbour Holdings' }]
          : [{ id: 'person-2', displayName: 'Robin Hale' }]
        return reply(route, { records: records.map((record) => ({ ...record,
          version: '1', values: {}, redactedKeys: [], teamId: base.ids.team,
          provider: 'hubspot', objectId, authorityId: 'contact-fixture-authority',
          authorityVersion: '1' })),
        scopes: [{ teamId: base.ids.team, status: 'ready', nextCursor: null }], nextCursor: null })
      }
      if (path === `/api/comms/conversations/${base.ids.conversation}/crm-suggestions`
        && method === 'GET') return reply(route, { suggestions: [...suggestions.values()], reviewStatus })
      if (path === `/api/comms/conversations/${base.ids.conversation}/crm-suggestions/retry`
        && method === 'POST') {
        writes.push({ operation: 'retry', body: request.postDataJSON() })
        if (failRetry) {
          failRetry = false
          return route.fulfill({ contentType: 'application/json', status: 503,
            body: JSON.stringify({ error: { code: 'CRM_REVIEW_UNAVAILABLE', message: 'Retry failed' } }) })
        }
        reviewStatus = 'pending'
        const staleAddress = suggestions.get(addressId)
        if (staleAddress?.actionReason === 'crm_changed') {
          suggestions.delete(addressId)
          suggestions.set(freshAddressId, { ...staleAddress, id: freshAddressId,
            status: 'open', canAct: true, canCancel: true, actionReason: null })
        }
        return reply(route, { suggestions: [...suggestions.values()], reviewStatus })
      }
      const match = path.match(/^\/api\/comms\/crm-suggestions\/([^/]+)\/(decision|confirm)$/)
      if (match && method === 'POST') {
        const [, id, operation] = match
        const item = suggestions.get(id)
        assert(item, `Unknown suggestion ${id}`)
        const body = request.postDataJSON()
        writes.push({ id, operation, body })
        assert.notEqual(body.action, 'always', 'The conversation must never send Always')
        if (operation === 'decision' && body.action !== 'cancel' && confirmNext) {
          confirmNext = false
          const confirmation = { message: 'Confirm adding Jessica to customer records?',
            continuation: 'confirm-jessica' }
          const pending = { ...item, canAct: false, canCancel: false, actionReason: 'confirmation_pending',
            confirmation }
          suggestions.set(id, pending)
          return reply(route, { state: 'confirmation', suggestion: pending, ...confirmation })
        }
        if (operation === 'confirm') assert.equal(body.continuation, 'confirm-jessica')
        const cancelled = body.action === 'cancel'
        const next = { ...item, displayName: body.name || item.displayName,
          status: cancelled ? 'cancelled' : 'created', actionReason: null, canCancel: false,
          confirmation: undefined }
        suggestions.set(id, next)
        return reply(route, { state: 'done', suggestion: next })
      }
      if (path === `/api/comms/conversations/${base.ids.conversation}` && method === 'GET') {
        return base.respond({ fulfill: (answer) => {
          const response = JSON.parse(answer.body)
          // The conversation's contact is linked to Casey Morgan, its likeliest owner of a number.
          response.data.conversation.contact = { ...response.data.conversation.contact, recordLink: {
            status: 'ready', id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
            key: { provider: 'hubspot', orgId: 'portal-123', teamId: 'portal-123', recordId: 'person-1' },
            record: { key: { provider: 'hubspot', orgId: 'portal-123', teamId: 'portal-123', recordId: 'person-1' },
              displayName: 'Casey Morgan', fetchedAt: now, emails: [], phones: [] },
            source: 'manual', linkedAt: now, linkedBy: null } }
          response.data.messages = response.data.messages.map((message) =>
            message.id === base.ids.inbound ? { ...message,
              body: 'We are going to include my colleague Jessica if it goes sideways. '
                + 'You can also call me on +44 7700 900123. '
                + 'Casey can be reached on +44 7700 900456. '
                + 'Our Bristol office is at 18 Market Street, Bristol. '
                + 'We opened Harbour Expansion Ltd.' } : message)
          return route.fulfill({ ...answer, body: JSON.stringify(response) })
        } }, request)
      }
      return base.respond(route, request)
    },
  }
}

const captureAt = async (page, name, target) => {
  await target.scrollIntoViewIfNeeded()
  await page.waitForTimeout(250)
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    `CRM suggestion overflowed horizontally: ${name}`)
  await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true })
}

const block = (page) => page.getByRole('region', { name: 'Found in this message' })
const capture = (page, name) => captureAt(page, name, block(page))

/** A phone gets at most two lines a row; a row with owner chips may take one more for them. */
const assertRowHeights = async (page, width) => {
  const heights = await page.locator('[data-crm-suggestion]').evaluateAll((rows) => rows.map((row) => ({
    id: row.getAttribute('data-crm-suggestion'), height: row.getBoundingClientRect().height,
  })))
  for (const { id, height } of heights) {
    const limit = id === phoneId && width < 768 ? 130 : 84
    assert(height <= limit, `Row ${id} is ${height}px tall at ${width}px`)
  }
}

const walk = async (browser, width) => {
  const fixture = createFixture()
  const { page, context } = await createCommsPage(browser, fixture, width, 844)
  const errors = []
  const diagnostics = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error') diagnostics.push(message.text())
  })
  page.on('response', (response) => {
    if (response.status() >= 400) diagnostics.push(`${response.status()} ${response.url()}`)
  })
  try {
    await page.goto(`${adminUrl}/comms/conversations/${fixture.base.ids.conversation}`)
    const row = (id) => page.locator(`[data-crm-suggestion="${id}"]`)
    const jessica = row(jessicaId)
    const cc = row(ccId)
    const phone = row(phoneId)
    const knownPhone = row(knownPhoneId)
    const address = row(addressId)
    const business = row(businessId)
    await block(page).waitFor()
    await jessica.getByText('Jessica · new person at Harbour Holdings').waitFor()
    await cc.getByText('maya@harbour.example · CC').waitFor()
    await phone.getByText('+44 7700 900123 · whose number?').waitFor()
    await phone.getByRole('button', { name: 'Add to Casey Morgan' }).waitFor()
    await phone.getByRole('button', { name: 'Add to Harbour Holdings' }).waitFor()
    await phone.getByRole('button', { name: 'Someone else…' }).waitFor()
    await knownPhone.getByText("+44 7700 900456 · Casey Morgan's number").waitFor()
    await address.getByText('18 Market Street, Bristol · new address for Harbour Holdings').waitFor()
    await business.getByText('Harbour Expansion Ltd · new business').waitFor()
    assert.equal(await page.getByRole('button', { name: 'Always' }).count(), 0, 'Always is never offered')
    assert.equal(await page.getByText('Checking recent messages', { exact: false }).count(), 0)
    assert.equal(await jessica.getByRole('button', { name: 'Dismiss Jessica' }).count(), 1)
    assert.equal(await cc.getByRole('button', { name: 'Add', exact: true }).isDisabled(), true)
    await assertRowHeights(page, width)
    await capture(page, `${width}-found-open`)
    await cc.getByRole('textbox', { name: 'Name' }).fill('Maya Patel')
    assert.equal(await cc.getByRole('button', { name: 'Add', exact: true }).isDisabled(), false)
    await capture(page, `${width}-cc-named`)

    await knownPhone.getByRole('button', { name: 'Add', exact: true }).click()
    await knownPhone.getByText('+44 7700 900456 · added').waitFor()
    assert.equal(fixture.writes.at(-1).id, knownPhoneId)
    assert.equal(fixture.writes.at(-1).body.target, undefined)

    await phone.getByRole('button', { name: 'Add to Casey Morgan' }).click()
    await phone.getByText('+44 7700 900123 · added').waitFor()
    assert.deepEqual(fixture.writes.at(-1).body, { action: 'create', target: {
      kind: 'person', provider: 'hubspot', objectId: '0-1', recordId: 'person-1' } })
    await capture(page, `${width}-phone-linked-person`)

    fixture.reopenPhone()
    await page.reload()
    await phone.getByRole('button', { name: 'Add to Harbour Holdings' }).click()
    await phone.getByText('+44 7700 900123 · added').waitFor()
    assert.deepEqual(fixture.writes.at(-1).body.target, {
      kind: 'business', provider: 'hubspot', objectId: '0-2', recordId: 'business-1' })

    fixture.reopenPhone()
    await page.reload()
    await phone.getByRole('button', { name: 'Someone else…' }).click()
    const picker = page.getByRole('dialog', { name: 'Whose number is +44 7700 900123?' })
    await picker.getByRole('combobox', { name: 'Record type' }).selectOption('0-1')
    await picker.getByRole('searchbox', { name: 'Search records' }).fill('Robin')
    await picker.getByRole('button', { name: 'Robin Hale' }).waitFor()
    await page.waitForTimeout(250)
    await page.screenshot({ path: join(shots, `${width}-phone-someone-else.png`), fullPage: true })
    await picker.getByRole('button', { name: 'Robin Hale' }).click()
    await picker.waitFor({ state: 'hidden' })
    await phone.getByText('+44 7700 900123 · added').waitFor()
    assert.deepEqual(fixture.writes.at(-1).body.target, {
      kind: 'person', provider: 'hubspot', objectId: '0-1', recordId: 'person-2' })

    fixture.confirmOnce()
    await jessica.getByRole('button', { name: 'Add', exact: true }).click()
    await jessica.getByText('Confirm adding Jessica to customer records?').waitFor()
    await page.reload()
    await jessica.getByText('Confirm adding Jessica to customer records?').waitFor()
    assert.equal(await jessica.getByRole('button', { name: 'Add', exact: true }).count(), 0)
    await capture(page, `${width}-provider-confirmation`)
    await jessica.getByRole('button', { name: 'Confirm' }).click()
    await jessica.getByText('Jessica · added').waitFor()
    assert.deepEqual(fixture.writes.filter((write) => write.id === jessicaId).map((write) => write.operation),
      ['decision', 'confirm'])

    await cc.getByRole('button', { name: 'Dismiss maya@harbour.example' }).click()
    await cc.waitFor({ state: 'detached' })
    assert.equal(fixture.writes.at(-1).body.action, 'cancel')
    fixture.suggestions.set(ccId, { ...fixture.suggestions.get(ccId), status: 'open',
      displayName: 'maya@harbour.example', actionReason: 'needs_name', canCancel: true })
    await page.reload()
    await cc.getByRole('textbox', { name: 'Name' }).fill('Maya Patel')
    await cc.getByRole('button', { name: 'Add', exact: true }).click()
    await cc.getByText('Maya Patel · added').waitFor()
    assert.equal(fixture.writes.at(-1).body.name, 'Maya Patel')
    await address.getByRole('button', { name: 'Add', exact: true }).click()
    await address.getByText('18 Market Street, Bristol · added').waitFor()
    assert.equal(fixture.writes.at(-1).id, addressId)
    await business.getByRole('button', { name: 'Add', exact: true }).click()
    // Every detail settled: the block folds to one line saying what happened.
    const folded = block(page).getByText('6 details added', { exact: true })
    await folded.waitFor()
    assert.equal(fixture.writes.at(-1).id, businessId)
    assert.equal(await page.locator('[data-crm-suggestion]').count(), 0, 'A settled block keeps its rows folded')
    await captureAt(page, `${width}-all-added-folded`, folded)
    await block(page).getByRole('button', { name: 'Show' }).click()
    await business.getByText('Harbour Expansion Ltd · added').waitFor()
    await capture(page, `${width}-all-added`)
    await block(page).getByRole('button', { name: 'Hide' }).click()
    await folded.waitFor()
    fixture.suggestions.set(addressId, { ...fixture.suggestions.get(addressId), status: 'cancelled' })
    await page.reload()
    const someNotAdded = block(page).getByText('5 added · 1 not added', { exact: true })
    await someNotAdded.waitFor()
    await captureAt(page, `${width}-some-not-added-folded`, someNotAdded)

    fixture.suggestions.set(jessicaId, { ...fixture.suggestions.get(jessicaId), status: 'open',
      canAct: false, canCancel: false, actionReason: 'confirmation_pending', confirmation: undefined })
    fixture.suggestions.set(addressId, { ...fixture.suggestions.get(addressId), status: 'open',
      canAct: false, canCancel: true, actionReason: 'crm_changed' })
    fixture.suggestions.set(businessId, { ...fixture.suggestions.get(businessId),
      status: 'open', canAct: false, canCancel: true, actionReason: 'unsupported' })
    await page.reload()
    await jessica.getByText('Being confirmed by someone else').waitFor()
    assert.equal(await jessica.getByRole('button', { name: 'Add', exact: true }).count(), 0)
    assert.equal(await jessica.getByRole('button', { name: 'Confirm' }).count(), 0)
    await address.getByText('The CRM changed').waitFor()
    await business.getByText("Can't be added here").waitFor()
    await assertRowHeights(page, width)
    await capture(page, `${width}-cannot-add`)
    await address.getByRole('button', { name: 'Recheck' }).click()
    const freshAddress = row(freshAddressId)
    await freshAddress.getByRole('button', { name: 'Add', exact: true }).waitFor()
    assert.equal(fixture.writes.at(-1).body.messageId, fixture.base.ids.inbound)
    assert.equal(await address.count(), 0)
    assert.equal(await page.getByText('Checking recent messages', { exact: false }).count(), 0,
      'A review in progress says nothing')

    fixture.suggestions.set(ccId, { ...fixture.suggestions.get(ccId), status: 'open',
      canAct: false, canCancel: false, actionReason: 'no_access' })
    fixture.setReviewStatus('deferred')
    await page.reload()
    await cc.getByText("You don't have access to add this").waitFor()
    assert.equal(await cc.getByRole('button', { name: 'Add', exact: true }).count(), 0)
    assert.equal(await cc.getByRole('button', { name: /^Dismiss/ }).count(), 0)
    const deferred = page.getByText('New customer details could not be checked yet')
    await deferred.waitFor()
    await captureAt(page, `${width}-deferred-review`, deferred)
    fixture.failRetryOnce()
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await page.getByText('Retry failed. Try again.').waitFor()
    assert.equal(await page.getByText('Something went wrong').count(), 0)
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    assert.equal(fixture.writes.at(-1).operation, 'retry')
    await deferred.waitFor({ state: 'hidden' })

    fixture.suggestions.set(jessicaId, { ...fixture.suggestions.get(jessicaId), status: 'unknown',
      canAct: false, canCancel: false, actionReason: 'outcome_unknown' })
    await page.reload()
    await jessica.getByText("Jessica · couldn't confirm it was added").waitFor()
    await jessica.getByRole('link', { name: 'Open records' }).waitFor()
    assert.equal(await page.getByRole('textbox', { name: 'CRM record link or ID' }).count(), 0,
      'The paste-a-record-link form is gone')
    await capture(page, `${width}-outcome-unknown`)

    fixture.suggestions.set(ccId, { ...fixture.suggestions.get(ccId), actionReason: 'crm_not_configured' })
    await page.reload()
    await cc.getByRole('link', { name: 'Connect a CRM to add this' }).waitFor()
    fixture.suggestions.set(ccId, { ...fixture.suggestions.get(ccId), status: 'open',
      canAct: false, canCancel: true, actionReason: 'identity_lookup_unavailable' })
    await page.reload()
    await cc.getByText('Maya Patel · CC').waitFor()
    await cc.getByText("Couldn't check if this email is new").waitFor()
    assert.equal(await cc.getByRole('button', { name: 'Add', exact: true }).count(), 0)
    await cc.getByRole('button', { name: 'Recheck' }).click()
    assert.equal(fixture.writes.at(-1).body.messageId, fixture.base.ids.inbound)
    fixture.suggestions.set(ccId, { ...fixture.suggestions.get(ccId), actionReason: 'identity_in_progress' })
    await page.reload()
    await cc.getByText('Being added from another message').waitFor()
    await cc.getByRole('button', { name: 'Recheck' }).waitFor()
    assert.equal(await cc.getByRole('button', { name: 'Add', exact: true }).count(), 0)
    await capture(page, `${width}-cc-recheck`)
    assert.deepEqual(errors, [])
    console.log(`PASS CRM suggestion rows ${width}px: found block, CC name, owner chips, someone else, settled fold, `
      + 'confirmation, add, dismiss, cannot-add sentences, recheck, deferred review, unknown outcome')
  } catch (error) {
    await page.screenshot({ path: join(shots, `${width}-failure.png`), fullPage: true }).catch(() => undefined)
    console.error(JSON.stringify({ body: await page.locator('body').innerText(), errors, diagnostics }))
    throw error
  } finally { await context.close() }
}

await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
try {
  await warmAdmin(browser, '/comms/conversations')
  for (const width of [1280, 390]) await walk(browser, width)
} finally {
  await browser.close()
  await admin.stop()
}
