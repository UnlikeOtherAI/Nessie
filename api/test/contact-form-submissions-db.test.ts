import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CONTACT_FORM_ROUTES,
  ContactFormSchema,
  ContactFormSubmissionPageSchema,
  ContactFormSubmissionSchema,
} from '@nessie/schemas'

import { contactWorld, filled, type ContactWorld } from './contact-form-fixture.js'
import { address } from './newsletter-signup-fixture.js'

/**
 * What a contact form kept, through the signed-in routes
 * (docs/standards/contact-forms.md → "Routes"): the Submissions page with its
 * filters, its search over the address and the name, its cursor and its
 * counts; a submission opened and marked read; one taken out; and the team as
 * the boundary.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const page = async (f: ContactWorld, formId: string, query = '') => {
  const response = await f.get(`${CONTACT_FORM_ROUTES.submissions(formId)}${query}`)
  assert.equal(response.statusCode, 200, response.body)
  return ContactFormSubmissionPageSchema.parse(response.json().data)
}

dbTest('a page of submissions: newest first, by filter and search, with the strip’s counts and a cursor', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.open()
  const jana = address('jana')
  const petr = address('petr')
  await f.contact.post(form, { ...filled(jana), FNAME: 'Jana', LNAME: 'Nováková', MARKETING: 'yes' })
  await f.contact.post(form, { ...filled(petr), FNAME: 'Petr', LNAME: 'Svoboda' })
  await f.contact.post(form, { ...filled(address('eva')), FNAME: 'Eva', LNAME: '100%_off' })
  const rows = await f.contact.submissions(form.id)
  // Apart in time, so newest first is a fact of the rows and not of the clock.
  for (const [index, row] of rows.entries()) {
    await f.prisma.contactFormSubmission.update({
      where: { id: row.id }, data: { createdAt: new Date(Date.now() - (rows.length - index) * 60_000) },
    })
  }

  const all = await page(f, form.id)
  assert.deepEqual(all.submissions.map((row) => row.email), [rows[2]!.email, petr, jana])
  assert.deepEqual(all.meta.counts, { all: 3, marketing: 1, unread: 3 })
  assert.equal(all.meta.total, 3)
  assert.equal(all.meta.nextCursor, null)
  const first = all.submissions.at(-1)!
  assert.equal(first.name, 'Jana Nováková', 'given and family name, joined')
  assert.equal(first.marketing, 'pending')
  assert.equal(first.readAt, null)
  assert.equal(first.record, null, 'the worker has not written the record yet')
  assert.deepEqual(first.values.DAYS, ['mon', 'fri'])

  assert.deepEqual((await page(f, form.id, '?filter=marketing')).submissions.map((row) => row.email), [jana])
  assert.deepEqual((await page(f, form.id, '?q=svoboda')).submissions.map((row) => row.email), [petr])
  assert.deepEqual((await page(f, form.id, `?q=${encodeURIComponent(jana.slice(0, 9))}`)).submissions
    .map((row) => row.email), [jana])
  // What a person typed is text: `%` and `_` match themselves.
  const literal = await page(f, form.id, `?q=${encodeURIComponent('100%_')}`)
  assert.deepEqual(literal.submissions.map((row) => row.email), [rows[2]!.email])
  assert.equal(literal.meta.total, 1)
  assert.deepEqual(literal.meta.counts, { all: 3, marketing: 1, unread: 3 }, 'the strip counts the form, not the search')

  const one = await page(f, form.id, '?limit=2')
  assert.equal(one.submissions.length, 2)
  assert.ok(one.meta.nextCursor)
  const two = await page(f, form.id, `?limit=2&cursor=${one.meta.nextCursor}`)
  assert.deepEqual(two.submissions.map((row) => row.email), [jana])
  assert.equal(two.meta.nextCursor, null)
  const bad = await f.get(`${CONTACT_FORM_ROUTES.submissions(form.id)}?cursor=nonsense`)
  assert.equal(bad.statusCode, 400)
})

dbTest('opening a submission marks it read, once, and it names the record once the worker wrote it', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.open()
  await f.contact.post(form, filled(address()))
  const [row] = await f.contact.submissions(form.id)
  const url = CONTACT_FORM_ROUTES.submission(form.id, row!.id)
  const read = ContactFormSubmissionSchema.parse((await f.get(url)).json().data)
  assert.equal(read.readAt, null, 'reading it is not opening it')

  const opened = await f.send('PATCH', url, { read: true })
  assert.equal(opened.statusCode, 200, opened.body)
  const first = ContactFormSubmissionSchema.parse(opened.json().data)
  assert.ok(first.readAt)
  f.as(f.seed.responder.id)
  const again = ContactFormSubmissionSchema.parse((await f.send('PATCH', url, { read: true })).json().data)
  assert.equal(again.readAt, first.readAt, 'opened again by anybody, it stays as first opened')
  assert.equal((await f.prisma.contactFormSubmission.findUniqueOrThrow({ where: { id: row!.id } })).readByUserId,
    f.seed.manager.id)
  const unread = await f.send('PATCH', url, { read: false })
  assert.equal(unread.statusCode, 400, 'there is no way back to unread')
  const form2 = ContactFormSchema.parse((await f.get(CONTACT_FORM_ROUTES.form(form.id))).json().data)
  assert.deepEqual(form2.counts, { total: 1, unread: 0 })

  await f.prisma.contactFormSubmission.update({
    where: { id: row!.id }, data: { authorityId: f.authority.id, providerRecordId: 'person-7' },
  })
  const named = ContactFormSubmissionSchema.parse((await f.get(url)).json().data)
  assert.deepEqual(named.record, { provider: 'deepcrm', recordId: 'person-7', teamKey: f.seed.teamA })
})

dbTest('a submission taken out is gone, with an audit that names no words', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.open()
  await f.contact.post(form, filled(address()))
  const [row] = await f.contact.submissions(form.id)
  const url = CONTACT_FORM_ROUTES.submission(form.id, row!.id)
  const bare = await f.app.inject({ method: 'DELETE', url, payload: { delete: true } })
  assert.equal(bare.statusCode, 403)
  assert.equal((await f.send('DELETE', url, { delete: true })).statusCode, 204)
  assert.equal(await f.prisma.contactFormSubmission.count({ where: { id: row!.id } }), 0)
  const missing = await f.send('DELETE', url, { delete: true })
  assert.equal(missing.statusCode, 404)
  assert.equal(missing.json().error.code, 'CONTACT_FORM_SUBMISSION_NOT_FOUND')
  const audit = await f.prisma.auditLog.findMany({
    where: { action: 'comms.contact_form.submission_deleted', resourceId: row!.id },
  })
  assert.equal(audit.length, 1)
  assert.equal(JSON.stringify(audit[0]?.metadata).includes('decaf'), false)
})

dbTest('another team’s submissions are nobody’s', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.open()
  await f.contact.post(form, filled(address()))
  const [row] = await f.contact.submissions(form.id)
  const url = CONTACT_FORM_ROUTES.submission(form.id, row!.id)
  f.as(f.seed.outsider.id)
  for (const response of [
    await f.get(url), await f.send('PATCH', url, { read: true }), await f.send('DELETE', url, { delete: true }),
  ]) {
    assert.equal(response.statusCode, 404)
    assert.equal(response.json().error.code, 'CONTACT_FORM_NOT_FOUND')
  }
  f.as(f.seed.manager.id)
  const other = await f.contact.form({}, { name: 'Other' })
  const wrongForm = await f.get(CONTACT_FORM_ROUTES.submission(other.id, row!.id))
  assert.equal(wrongForm.statusCode, 404)
  assert.equal(wrongForm.json().error.code, 'CONTACT_FORM_SUBMISSION_NOT_FOUND')
})
