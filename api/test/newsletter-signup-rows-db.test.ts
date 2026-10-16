import assert from 'node:assert/strict'
import test from 'node:test'

import { NewsletterSignupPageSchema, NewsletterSignupSchema } from '@nessie/schemas'

import { address, FIELDS, ROOT, signupWorld, type SignupWorld } from './newsletter-signup-fixture.js'

/**
 * The people a form staged, as the Signups tab reads them
 * (docs/standards/newsletter.md → "Signup forms"): newest first, filtered by
 * state, found by address or by the name they typed, paged without moving; a
 * pending person's email again; a row taken out.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const seedRows = async (f: SignupWorld, formId: string) => {
  const people = [
    { email: address('anna'), name: ['Anna', 'Dvořák'], state: 'pending' },
    { email: address('bert'), name: ['Bert', ''], state: 'confirmed' },
    { email: address('cleo'), name: ['Cleo', 'Novak'], state: 'added' },
    { email: address('dora'), name: ['Dora', ''], state: 'blocked' },
    { email: address('emil'), name: ['Emil', 'Novák'], state: 'expired' },
  ]
  let at = Date.now() - 3_600_000
  for (const person of people) {
    at += 60_000
    await f.prisma.newsletterSignup.create({ data: {
      createdAt: new Date(at), email: person.email, formId, organizationId: f.seed.organizationId,
      state: person.state, teamId: f.seed.teamA,
      ...(person.state === 'added'
        ? { authorityId: f.authority.id, providerRecordId: 'crm-cleo', values: undefined }
        : {
          values: { EMAIL: person.email, FNAME: person.name[0]!, ...(person.name[1] ? { LNAME: person.name[1] } : {}) },
        }),
      ...(person.state === 'blocked' ? { blockedCode: 'duplicate' } : {}),
    } })
  }
  return people
}

const page = async (f: SignupWorld, formId: string, query = '') => {
  const response = await f.get(`${ROOT}/forms/${formId}/signups${query}`)
  assert.equal(response.statusCode, 200, response.body)
  return NewsletterSignupPageSchema.parse(response.json().data)
}

dbTest('the signups page: newest first, by state, by address or typed name, paged in place', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm(FIELDS)
  const people = await seedRows(f, form.id)

  const all = await page(f, form.id)
  assert.equal(all.meta.total, 5)
  assert.deepEqual(all.rows.map((row) => row.email), people.map((person) => person.email).reverse())
  const anna = all.rows.find((row) => row.email === people[0]!.email)
  assert.equal(anna?.name, 'Anna Dvořák')
  assert.equal(anna?.record, null)
  const cleo = all.rows.find((row) => row.email === people[2]!.email)
  assert.deepEqual(cleo?.record, { provider: 'deepcrm', recordId: 'crm-cleo', teamKey: f.seed.teamA })
  assert.equal(cleo?.values, null)
  assert.equal(all.rows.find((row) => row.state === 'blocked')?.blockedCode, 'duplicate')

  assert.deepEqual((await page(f, form.id, '?filter=pending')).rows.map((row) => row.email), [people[0]!.email])
  assert.deepEqual((await page(f, form.id, '?filter=blocked')).rows.map((row) => row.state), ['blocked'])
  // A name is found in what they typed, letter case aside; `%` is a character, never a wildcard.
  // Cleo is in the CRM now: what she typed is gone, and so is finding her by it.
  assert.deepEqual((await page(f, form.id, '?q=NOV')).rows.map((row) => row.email), [people[4]!.email])
  assert.deepEqual((await page(f, form.id, `?q=${encodeURIComponent(people[1]!.email.slice(0, 9))}`)).rows
    .map((row) => row.email), [people[1]!.email])
  assert.equal((await page(f, form.id, '?q=%25')).meta.total, 0)

  const first = await page(f, form.id, '?limit=2')
  assert.equal(first.meta.hasMore, true)
  // Somebody new signing up meanwhile does not move the next page.
  await f.submit(form, { EMAIL: address('newest'), FNAME: 'Newest' })
  const second = await page(f, form.id, `?limit=2&cursor=${first.meta.nextCursor}`)
  assert.deepEqual(second.rows.map((row) => row.email), [people[2]!.email, people[1]!.email])
  const bad = await f.get(`${ROOT}/forms/${form.id}/signups?cursor=nonsense`)
  assert.equal(bad.statusCode, 400)
})

dbTest('a pending person’s email again is one more confirmation; anybody else has nothing to confirm', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm(FIELDS)
  const people = await seedRows(f, form.id)
  const pending = await f.signup(form.id, people[0]!.email)
  assert.ok(pending)
  const resent = await f.send('POST', `${ROOT}/forms/${form.id}/signups/${pending.id}/resend`, {})
  assert.equal(resent.statusCode, 200, resent.body)
  assert.equal(NewsletterSignupSchema.parse(resent.json().data).name, 'Anna Dvořák')
  assert.equal((await f.signup(form.id, people[0]!.email))?.confirmationCount, 1)
  assert.deepEqual((await f.confirmations(pending.id)).map((job) => job.idempotencyKey),
    [`newsletter-signup-confirm:${pending.id}:1`])

  const confirmed = await f.signup(form.id, people[1]!.email)
  const refused = await f.send('POST', `${ROOT}/forms/${form.id}/signups/${confirmed!.id}/resend`, {})
  assert.equal(refused.statusCode, 409)
  assert.equal(refused.json().error.code, 'NEWSLETTER_SIGNUP_NOT_PENDING')
  const elsewhere = await f.openForm()
  const wrongForm = await f.send('POST', `${ROOT}/forms/${elsewhere.id}/signups/${pending.id}/resend`, {})
  assert.equal(wrongForm.statusCode, 404)
  assert.equal(wrongForm.json().error.code, 'NEWSLETTER_SIGNUP_NOT_FOUND')
})

dbTest('taking a row out leaves the CRM as it is, and is audited without the address', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm()
  const people = await seedRows(f, form.id)
  const added = await f.signup(form.id, people[2]!.email)
  const bare = await f.send('DELETE', `${ROOT}/forms/${form.id}/signups/${added!.id}`, {})
  assert.equal(bare.statusCode, 400)
  const deleted = await f.send('DELETE', `${ROOT}/forms/${form.id}/signups/${added!.id}`, { delete: true })
  assert.equal(deleted.statusCode, 204)
  assert.equal(await f.signup(form.id, people[2]!.email), null)
  const [audit] = await f.prisma.auditLog.findMany({
    where: { action: 'comms.newsletter.signup_deleted', resourceId: added!.id },
  })
  assert.ok(audit)
  assert.equal(JSON.stringify(audit.metadata).includes('@'), false)
  f.as(f.seed.outsider.id)
  const pending = await f.signup(form.id, people[0]!.email)
  const foreign = await f.send('DELETE', `${ROOT}/forms/${form.id}/signups/${pending!.id}`, { delete: true })
  assert.equal(foreign.statusCode, 404)
})
