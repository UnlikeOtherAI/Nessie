import assert from 'node:assert/strict'
import {
  CommsContactListSchema,
  NEWSLETTER_EMPTY_BRAND,
  NewsletterRecordStandingSchema,
  NewsletterSettingsSchema,
} from '@nessie/schemas'

import { createCrmFixture } from '../crm-records/fixtures.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

/**
 * The two places the newsletter shows up on a screen that is not its own, on
 * the routed admin itself: the section on a person's record, and the door on a
 * contact list. Those pages are the CRM's and the Contacts', so they run over
 * the fixture their own suite uses (`../crm-records/fixtures.mjs`), with the
 * newsletter's routes answered here in the contract's shapes.
 */

const LIST = CommsContactListSchema.parse({
  count: 1, createdAt: '2026-01-12T09:00:00.000Z', id: '50000000-0000-4000-8000-000000000001', name: 'Newsletter',
})
const SETTINGS = NewsletterSettingsSchema.parse({
  brand: NEWSLETTER_EMPTY_BRAND, challenge: null, followUp: { byList: {}, defaultAgentId: null }, picturesFolder: null, postalAddress: '',
})
const standing = () => NewsletterRecordStandingSchema.parse({
  consent: { at: '2026-06-06T08:12:00.000Z', source: 'unsubscribe', state: 'declined' },
  recent: [
    { campaignId: '30000000-0000-4000-8000-000000000010', name: 'October hours', outcome: 'clicked',
      sentAt: '2026-10-01T07:30:00.000Z' },
    { campaignId: '30000000-0000-4000-8000-000000000009', name: 'September news', outcome: 'opened',
      sentAt: '2026-09-14T07:30:00.000Z' },
    { campaignId: '30000000-0000-4000-8000-000000000006', name: 'June news', outcome: 'unopened',
      sentAt: '2026-06-01T07:30:00.000Z' },
  ],
  skipped: [
    { at: '2026-06-06T08:12:00.000Z', email: 'casey@acme.example', id: '90000000-0000-4000-8000-000000000001',
      kind: 'unsubscribed', list: { id: '50000000-0000-4000-8000-000000000002', name: 'Workshop alumni' },
      reason: 'tooMany' },
    { at: '2026-03-03T07:31:00.000Z', email: 'casey@old-workshop.example', id: '90000000-0000-4000-8000-000000000002',
      kind: 'bounced', list: null, reason: null },
  ],
})

const json = (route, data) => route.fulfill({ body: JSON.stringify({ data }), contentType: 'application/json', status: 200 })

export const walkInContext = async (browser, width, shoot) => {
  const fixture = createCrmFixture('deepcrm')
  const recordId = fixture.records.contacts.id
  const customerPath = `/comms/customers/deepcrm/${fixture.ids.team}/${recordId}`
  const detailPath = `/api/v1/comms/crm-records/contacts/deepcrm/${fixture.ids.team}`
    + `/objects/${fixture.objectIds.contacts}/records/${recordId}`
  const recordReads = new Set()
  let known = standing()
  const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
    class QuietWebSocket extends EventTarget { static OPEN = 1; readyState = 1; close() {} send() {} }
    window.WebSocket = QuietWebSocket
  })
  await context.route('**/api/**', (route, request) => {
    const path = new URL(request.url()).pathname
    const method = request.method()
    if (path === '/api/v1/comms/contact-lists' && method === 'GET') return json(route, { lists: [LIST] })
    if (method === 'GET' && (path === detailPath || path === `/api/v1${customerPath}`)) recordReads.add(path)
    if (path === `/api/v1/comms/newsletter/records/${recordId}` && method === 'GET') return json(route, known)
    if (path.startsWith('/api/v1/comms/newsletter/suppressions/') && method === 'DELETE') {
      assert.deepEqual(request.postDataJSON(), { delete: true })
      known = { ...known, skipped: known.skipped.filter((row) => !path.endsWith(`/${row.id}`)) }
      // A delete answers nothing, as the server's does.
      return route.fulfill({ status: 204 })
    }
    if (path === '/api/v1/comms/newsletter/campaigns') return json(route, { campaigns: [] })
    if (path === '/api/v1/comms/newsletter/templates') return json(route, { templates: [] })
    if (path === '/api/v1/comms/newsletter/settings') return json(route, SETTINGS)
    // The record page also asks whether anyone is watching the record: nobody is.
    if (path.endsWith('/watch/targets')) return json(route, { agentIds: [] })
    if (path.endsWith('/watch')) return json(route, { watch: null })
    // And for the record's history and next steps: there are none.
    if (path.includes('/journal/')) return json(route, { items: [], nextCursor: null })
    if (path === '/api/v1/comms/tasks' && method === 'GET') {
      return json(route, { items: [], meta: { page: 1, pageCount: 1, total: 0, pageSize: 3 } })
    }
    return fixture.respond(route, request)
  })
  const tab = await context.newPage()
  const errors = []
  tab.on('pageerror', (error) => { errors.push(String(error)); console.error(`page error at ${width}px: ${String(error)}`) })
  try {
    // A person's record: under its own fields, what the newsletters know, and the way to undo a stop.
    await tab.goto(`${ADMIN_URL}${customerPath}`, { timeout: 300_000 })
    await tab.getByRole('heading', { exact: true, name: 'Casey Morgan' }).waitFor({ timeout: 300_000 })
    assert.deepEqual([...recordReads], [detailPath], 'the person opened with CRM fields, without a summary fallback')
    // The record's own fields, and the newsletters under them, are its Details: a tab, or a choice in the
    // sections menu where the tabs do not fit.
    const details = tab.getByRole('tab', { exact: true, name: 'Details' })
    const sections = tab.getByRole('button', { exact: true, name: 'Record sections' })
    await details.or(sections).first().waitFor({ timeout: 60_000 })
    if (await sections.isVisible()) {
      await sections.click()
      await tab.getByRole('option', { exact: true, name: 'Details' }).click()
    } else await details.click()
    await tab.getByText('The last newsletters they got').waitFor({ timeout: 60_000 })
    await tab.getByText('casey@acme.example unsubscribed from Workshop alumni').scrollIntoViewIfNeeded()
    await shoot(tab, `record-page-${width}.png`, { fullPage: true })
    await tab.getByRole('button', { name: 'Try this address again' }).click()
    await tab.getByText('Send to casey@old-workshop.example again?').waitFor({ timeout: 60_000 })
    await tab.getByTestId('confirm-dialog-confirm').click()
    await tab.getByText('Mail to casey@old-workshop.example bounced').waitFor({ state: 'detached', timeout: 60_000 })

    // A contact list: its header's door opens New campaign with that list chosen.
    await tab.goto(`${ADMIN_URL}/comms/customers?list=${LIST.id}`, { timeout: 300_000 })
    await tab.getByRole('heading', { exact: true, level: 1, name: LIST.name }).waitFor({ timeout: 120_000 })
    const door = tab.getByRole('link', { name: 'Send a newsletter to this list' })
    if (await door.count() === 0) {
      // A narrow header folds its actions into More.
      await tab.getByRole('button', { name: 'More' }).first().click()
      await shoot(tab, `list-door-${width}.png`)
      await tab.getByRole('menuitem', { name: 'Send a newsletter to this list' }).click()
    } else {
      await shoot(tab, `list-door-${width}.png`)
      await door.click()
    }
    const dialog = tab.getByRole('dialog')
    await dialog.getByText('One email, sent once to one list.').waitFor({ timeout: 120_000 })
    assert.equal(await dialog.getByRole('combobox', { name: 'Send to' }).inputValue(), LIST.id, 'the list arrives chosen')
    assert.equal(new URL(tab.url()).search, '', 'the instruction is consumed: Back and a reload land on the page alone')
    await shoot(tab, `list-door-new-campaign-${width}.png`)
    assert.deepEqual(errors, [], `page errors at ${width}px`)
  } catch (error) {
    // What the page showed when a step did not find what it waited for.
    await shoot(tab, `in-context-failed-${width}.png`, { fullPage: true, settled: false }).catch(() => {})
    throw error
  } finally {
    await context.close()
  }
}
