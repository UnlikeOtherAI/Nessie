#!/usr/bin/env node
// A routed conversation journey with stateful, test-only CRM suggestion responses.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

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

const reply = (route, data) => route.fulfill({ contentType: 'application/json',
  body: JSON.stringify({ data }) })

const createFixture = () => {
  const base = createCommsFixtures()
  const writes = []
  let confirmNext = false
  let failRetry = false
  let failReconcile = false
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
      displayName: '+44 7700 900123', companyName: null, businessRecordId: null,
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
  return {
    base, writes, suggestions,
    confirmOnce: () => { confirmNext = true },
    failRetryOnce: () => { failRetry = true },
    failReconcileOnce: () => { failReconcile = true },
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
          : [{ id: 'person-1', displayName: 'Casey Morgan' }]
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
      if (path === `/api/comms/crm-suggestions/${jessicaId}/reconcile` && method === 'POST') {
        const body = request.postDataJSON()
        writes.push({ id: jessicaId, operation: 'reconcile', body })
        if (failReconcile) {
          failReconcile = false
          return route.fulfill({ contentType: 'application/json', status: 409,
            body: JSON.stringify({ error: { code: 'CRM_SUGGESTION_RECORD_MISMATCH',
              message: 'Record does not match' } }) })
        }
        const item = suggestions.get(jessicaId)
        const next = { ...item, status: 'open', canAct: true, canCancel: true,
          actionReason: null }
        suggestions.set(jessicaId, next)
        return reply(route, { state: 'done', suggestion: next })
      }
      const match = path.match(/^\/api\/comms\/crm-suggestions\/([^/]+)\/(decision|confirm)$/)
      if (match && method === 'POST') {
        const [, id, operation] = match
        const item = suggestions.get(id)
        assert(item, `Unknown suggestion ${id}`)
        const body = request.postDataJSON()
        writes.push({ id, operation, body })
        if (operation === 'decision' && body.action !== 'cancel' && confirmNext) {
          confirmNext = false
          const confirmation = { message: 'Confirm adding Jessica to customer records?',
            continuation: 'confirm-jessica' }
          const pending = { ...item, canAct: false, actionReason: 'confirmation_pending', confirmation }
          suggestions.set(id, pending)
          return reply(route, { state: 'confirmation', suggestion: pending, ...confirmation })
        }
        if (operation === 'confirm') assert.equal(body.continuation, 'confirm-jessica')
        const cancelled = body.action === 'cancel'
        const next = { ...item, displayName: body.name || item.displayName,
          status: cancelled ? 'cancelled' : 'created', actionReason: null, canCancel: false,
          autoCreateEnabled: body.action === 'always', confirmation: undefined }
        suggestions.set(id, next)
        return reply(route, { state: 'done', suggestion: next })
      }
      if (path === `/api/comms/conversations/${base.ids.conversation}` && method === 'GET') {
        return base.respond({ fulfill: (answer) => {
          const response = JSON.parse(answer.body)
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

const capture = (page, name, suggestionId = jessicaId) => captureAt(page, name,
  page.locator(`[data-crm-suggestion="${suggestionId}"]`))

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
    const jessica = page.locator(`[data-crm-suggestion="${jessicaId}"]`)
    const cc = page.locator(`[data-crm-suggestion="${ccId}"]`)
    const phone = page.locator(`[data-crm-suggestion="${phoneId}"]`)
    const knownPhone = page.locator(`[data-crm-suggestion="${knownPhoneId}"]`)
    const address = page.locator(`[data-crm-suggestion="${addressId}"]`)
    const business = page.locator(`[data-crm-suggestion="${businessId}"]`)
    await jessica.getByText('New person: Jessica').waitFor()
    await cc.getByText('CC on this email').waitFor()
    await cc.getByText('Add a person for maya@harbour.example').waitFor()
    await phone.getByText('New contact detail: +44 7700 900123').waitFor()
    await phone.getByText('This detail is not linked to a record yet.').waitFor()
    await phone.getByText('Choose the person or business this detail belongs to.').waitFor()
    await knownPhone.getByText('Add to person: Casey Morgan').waitFor()
    await address.getByText('New location: 18 Market Street, Bristol').waitFor()
    await address.getByText('18 Market Street, Bristol, UK').waitFor()
    await business.getByText('New business: Harbour Expansion Ltd').waitFor()
    assert.equal(await jessica.getByText('Business: Harbour Holdings').count(), 1)
    assert.equal(await jessica.getByRole('button', { name: 'Always' }).count(), 0,
      'Unattended CRM creation must not appear without an authorized grant')
    assert.equal(await cc.getByRole('button', { name: 'Always' }).count(), 0,
      'A provider without unattended authority must not offer Always')
    assert.equal(await cc.getByRole('button', { name: 'Create' }).isDisabled(), true)
    await cc.getByRole('textbox', { name: 'Name' }).fill('Maya Patel')
    await capture(page, `${width}-message-open`)
    await capture(page, `${width}-cc-open`, ccId)
    await capture(page, `${width}-phone-needs-link`, phoneId)
    await capture(page, `${width}-phone-known-person`, knownPhoneId)
    await knownPhone.getByRole('button', { name: 'Create' }).click()
    await knownPhone.getByText('Added to customer records').waitFor()
    assert.equal(fixture.writes.at(-1).id, knownPhoneId)
    assert.equal(fixture.writes.at(-1).body.target, undefined)
    await capture(page, `${width}-phone-known-person-created`, knownPhoneId)
    await phone.getByRole('button', { name: 'Choose a record' }).click()
    await phone.getByRole('combobox', { name: 'Record type' }).selectOption('0-2')
    await phone.getByRole('searchbox', { name: 'Search records' }).fill('Harbour')
    await phone.getByRole('button', { name: 'Harbour Holdings' }).click()
    await phone.getByRole('button', { name: 'Create' }).waitFor()
    await capture(page, `${width}-phone-business-target`, phoneId)
    await phone.getByRole('button', { name: 'Create' }).click()
    await phone.getByText('Added to customer records').waitFor()
    assert.deepEqual(fixture.writes.at(-1).body.target, {
      kind: 'business', provider: 'hubspot', objectId: '0-2', recordId: 'business-1',
    })
    await capture(page, `${width}-phone-business-created`, phoneId)
    await capture(page, `${width}-address-with-business`, addressId)
    await capture(page, `${width}-business-open`, businessId)

    fixture.confirmOnce()
    await jessica.getByRole('button', { name: 'Create' }).click()
    await jessica.getByText('Confirm adding Jessica to customer records?').waitFor()
    await capture(page, `${width}-provider-confirmation`)
    await page.reload()
    await jessica.getByText('Confirm adding Jessica to customer records?').waitFor()
    assert.equal(await jessica.getByRole('button', { name: 'Create' }).count(), 0)
    await capture(page, `${width}-provider-confirmation-reloaded`)
    await jessica.getByRole('button', { name: 'Confirm' }).click()
    await jessica.getByText('Added to customer records').waitFor()
    assert.deepEqual(fixture.writes.filter((row) => row.id === jessicaId).map((row) => row.operation),
      ['decision', 'confirm'])
    await capture(page, `${width}-created`)

    await cc.getByRole('button', { name: 'Cancel' }).click()
    await cc.getByText('Not added').waitFor()
    await capture(page, `${width}-cancelled`, ccId)

    fixture.suggestions.set(ccId, { ...fixture.suggestions.get(ccId), status: 'open',
      displayName: 'maya@harbour.example', actionReason: 'needs_name', canCancel: true })
    await page.reload()
    await cc.getByRole('textbox', { name: 'Name' }).fill('Maya Patel')
    await cc.getByRole('button', { name: 'Create' }).click()
    await cc.getByText('Added to customer records').waitFor()
    assert.equal(fixture.writes.at(-1).body.name, 'Maya Patel')
    await capture(page, `${width}-cc-created`, ccId)

    await address.getByRole('button', { name: 'Create' }).click()
    await address.getByText('Added to customer records').waitFor()
    assert.equal(fixture.writes.at(-1).id, addressId)
    await capture(page, `${width}-address-created`, addressId)
    await business.getByRole('button', { name: 'Create' }).click()
    await business.getByText('Added to customer records').waitFor()
    assert.equal(fixture.writes.at(-1).id, businessId)
    await capture(page, `${width}-business-created`, businessId)

    fixture.suggestions.set(jessicaId, { ...fixture.suggestions.get(jessicaId), status: 'open',
      canAct: false, canCancel: false, actionReason: 'confirmation_pending', confirmation: undefined })
    await page.reload()
    await jessica.getByText('Another person is confirming this addition.').waitFor()
    assert.equal(await jessica.getByRole('button', { name: 'Create' }).count(), 0)
    assert.equal(await jessica.getByRole('button', { name: 'Confirm' }).count(), 0)
    await capture(page, `${width}-confirmation-other-viewer`)

    fixture.suggestions.set(addressId, { ...fixture.suggestions.get(addressId), status: 'open',
      canAct: false, canCancel: true, actionReason: 'crm_changed' })
    await page.reload()
    await address.getByText("This team's CRM changed.").waitFor()
    await capture(page, `${width}-crm-changed`, addressId)
    fixture.suggestions.set(businessId, { ...fixture.suggestions.get(businessId),
      status: 'open', canAct: false, canCancel: true, actionReason: 'unsupported' })
    await page.reload()
    await business.getByText('This detail cannot be added to the current CRM record.').waitFor()
    await capture(page, `${width}-unsupported`, businessId)
    await address.getByRole('button', { name: 'Recheck message' }).click()
    const freshAddress = page.locator(`[data-crm-suggestion="${freshAddressId}"]`)
    await freshAddress.getByRole('button', { name: 'Create' }).waitFor()
    assert.equal(fixture.writes.at(-1).body.messageId, fixture.base.ids.inbound)
    assert.equal(await address.count(), 0)
    await page.getByText('Checking recent messages for new customer details…').waitFor()
    await capture(page, `${width}-crm-rechecked`, freshAddressId)

    fixture.suggestions.set(ccId, { ...fixture.suggestions.get(ccId), status: 'open',
      canAct: false, canCancel: false, actionReason: 'no_access' })
    fixture.setReviewStatus('deferred')
    await page.reload()
    await cc.getByText('You cannot change customer records for this conversation.').waitFor()
    assert.equal(await cc.getByRole('button', { name: 'Create' }).count(), 0)
    assert.equal(await cc.getByRole('button', { name: 'Cancel' }).count(), 0)
    await page.getByText('New customer details could not be checked yet.').waitFor()
    await capture(page, `${width}-no-access-and-deferred`, ccId)
    await captureAt(page, `${width}-deferred-review`,
      page.getByText('New customer details could not be checked yet.'))
    fixture.failRetryOnce()
    await page.getByRole('button', { name: 'Retry' }).click()
    await page.getByText('Retry failed. Try again.').waitFor()
    assert.equal(await page.getByText('Something went wrong').count(), 0)
    await captureAt(page, `${width}-retry-failed`, page.getByText('Retry failed. Try again.'))
    await page.getByRole('button', { name: 'Retry' }).click()
    assert.equal(fixture.writes.at(-1).operation, 'retry')
    await page.getByText('New customer details could not be checked yet.').waitFor({ state: 'hidden' })
    fixture.suggestions.set(jessicaId, { ...fixture.suggestions.get(jessicaId), status: 'unknown',
      canAct: false, canCancel: false, actionReason: 'outcome_unknown' })
    await page.reload()
    await jessica.getByText('This may have been created. Review the CRM record before trying again.').waitFor()
    await capture(page, `${width}-outcome-unknown`)
    fixture.failReconcileOnce()
    await jessica.getByRole('textbox', { name: 'CRM record link or ID' })
      .fill(`/comms/customers/deepcrm/team/record-jessica`)
    await jessica.getByRole('button', { name: 'Confirm matching record' }).click()
    await jessica.getByText('Could not verify that record. Check the link and try again.').waitFor()
    assert.equal(await page.getByText('Something went wrong').count(), 0)
    await capture(page, `${width}-record-verification-failed`)
    await jessica.getByRole('button', { name: 'Confirm matching record' }).click()
    await jessica.getByRole('button', { name: 'Create' }).waitFor()
    assert.equal(fixture.writes.at(-1).body.recordId, 'record-jessica')
    await capture(page, `${width}-record-verified`)
    fixture.suggestions.set(ccId, { ...fixture.suggestions.get(ccId),
      actionReason: 'crm_not_configured' })
    await page.reload()
    await cc.getByRole('link', { name: 'Set up customer records' }).waitFor()
    await capture(page, `${width}-crm-not-configured`, ccId)
    fixture.suggestions.set(ccId, { ...fixture.suggestions.get(ccId), status: 'open',
      canAct: false, canCancel: true, actionReason: 'identity_lookup_unavailable' })
    await page.reload()
    await cc.getByText('The CRM could not confirm this email is new.', { exact: false }).waitFor()
    await cc.getByText('Possible person: Maya Patel').waitFor()
    await cc.getByRole('link', { name: 'Check CRM settings' }).waitFor()
    assert.equal(await cc.getByRole('button', { name: 'Create' }).count(), 0)
    await capture(page, `${width}-cc-lookup-unavailable`, ccId)
    await cc.getByRole('button', { name: 'Recheck message' }).click()
    assert.equal(fixture.writes.at(-1).body.messageId, fixture.base.ids.inbound)
    assert.equal(await cc.getByRole('button', { name: 'Create' }).count(), 0)
    fixture.suggestions.set(ccId, { ...fixture.suggestions.get(ccId),
      actionReason: 'identity_in_progress' })
    await page.reload()
    await cc.getByText('This CC email is being added from another message.', { exact: false }).waitFor()
    await cc.getByText('Possible person: Maya Patel').waitFor()
    assert.equal(await cc.getByRole('button', { name: 'Create' }).count(), 0)
    await cc.getByRole('button', { name: 'Recheck message' }).waitFor()
    await capture(page, `${width}-cc-identity-in-progress`, ccId)
    assert.deepEqual(errors, [])
    console.log(`PASS CRM suggestion cards ${width}px: message, CC, target picker, confirmation, `
      + 'create, cancel, access refusal, deferred review, unknown outcome')
  } catch (error) {
    await page.screenshot({ path: join(shots, `${width}-failure.png`), fullPage: true }).catch(() => undefined)
    console.error(JSON.stringify({ body: await page.locator('body').innerText(), errors, diagnostics }))
    throw error
  } finally { await context.close() }
}

await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/comms/conversations')
  for (const width of [1280, 390]) await walk(browser, width)
} finally {
  await browser.close()
  await admin.stop()
}
