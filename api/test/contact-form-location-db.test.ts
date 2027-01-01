import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CONTACT_FORM_ROUTES,
  ContactFormSubmissionPageSchema,
  NewsletterSignupPageSchema,
  PUBLIC_FORM_LOCATION_UNKNOWN,
} from '@nessie/schemas'

import { createFastifyTrustProxyConfig } from '../src/lib/rate-limit.js'
import { createCityDatabase } from '../src/services/comms/public-forms/city-database.js'
import { CITY_RECORDS, cityEdition } from './contact-form-city-fixture.js'
import { contactWorld, filled, result } from './contact-form-fixture.js'
import { address, ROOT } from './newsletter-signup-fixture.js'

/**
 * Where a submission and a signup came from
 * (docs/standards/public-form-location.md), against real Postgres and a real
 * city database: nothing kept while a form's setting is off, the place while
 * it is on, never one a visitor wrote in a header, and the address itself
 * only by its own setting.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const LONDON = { city: 'London', country: 'GB', region: 'England' }
const BRNO = { city: 'Brno', country: 'CZ', region: 'South Moravian' }
const PROXY = '172.18.0.2'

const world = async (t: test.TestContext) => {
  const located: string[] = []
  const cities = createCityDatabase({
    fetchImpl: async () => new Response(cityEdition(CITY_RECORDS)), wanted: async () => true,
  })
  await cities.refresh()
  const f = await contactWorld(t, {
    locate: (ip) => {
      located.push(ip)
      return cities.locate(ip)
    },
    // As production: one proxy, known by its address, whose own header is believed.
    trustProxy: createFastifyTrustProxyConfig(1, PROXY).trustProxy,
  })
  const rowOf = async (formId: string) => (await f.contact.submissions(formId)).at(-1)
  const locationOf = async (formId: string) => (await rowOf(formId))?.location
  return { ...f, located, locationOf, rowOf }
}

dbTest('a form records no location until it is switched on, and the address is not even looked up', async (t) => {
  const f = await world(t)
  const form = await f.contact.open()
  assert.equal(form.recordLocation, false)
  assert.equal(form.recordIpAddress, false)
  assert.equal(result((await f.contact.post(form, filled(address()), { ip: '81.2.69.142' })).body).result, 'success')
  assert.equal(await f.locationOf(form.id), null)
  assert.equal((await f.rowOf(form.id))?.ipAddress, null)
  const signupForm = await f.openForm()
  assert.equal(signupForm.recordLocation, false)
  assert.equal(signupForm.recordIpAddress, false)
  const email = address()
  await f.submit(signupForm, { EMAIL: email }, { ip: '81.2.69.142' })
  assert.equal((await f.signup(signupForm.id, email))?.location, null)
  assert.equal((await f.signup(signupForm.id, email))?.ipAddress, null)
  assert.deepEqual(f.located, [])
})

dbTest('a contact form switched on keeps the place, reads it back, and keeps no address', async (t) => {
  const f = await world(t)
  const form = await f.contact.open({ recordLocation: true })
  assert.equal(form.recordLocation, true)
  await f.contact.post(form, filled(address()), { ip: '81.2.69.142' })
  assert.deepEqual(await f.locationOf(form.id), LONDON)
  await f.contact.post(form, filled(address()), { ip: '2a00:1028:83a0::1' })
  assert.deepEqual(await f.locationOf(form.id), BRNO)
  // An address the database does not know is still a submission.
  const unknown = await f.contact.post(form, filled(address()), { ip: '192.0.2.1' })
  assert.equal(result(unknown.body).result, 'success')
  assert.deepEqual(await f.locationOf(form.id), PUBLIC_FORM_LOCATION_UNKNOWN)

  const page = ContactFormSubmissionPageSchema.parse(
    (await f.get(CONTACT_FORM_ROUTES.submissions(form.id))).json().data)
  assert.deepEqual(page.submissions.map((row) => row.location), [PUBLIC_FORM_LOCATION_UNKNOWN, BRNO, LONDON])
  const stored = JSON.stringify(await f.contact.submissions(form.id))
  for (const ip of ['81.2.69.142', '2a00:1028', '192.0.2.1', '49.19', '16.60']) assert.equal(stored.includes(ip), false, ip)

  // Switched off again, the next one keeps nothing and the earlier ones stay.
  await f.send('PATCH', CONTACT_FORM_ROUTES.form(form.id), { recordLocation: false })
  await f.contact.post(form, filled(address()), { ip: '81.2.69.142' })
  assert.deepEqual((await f.contact.submissions(form.id)).map((row) => row.location),
    [LONDON, BRNO, PUBLIC_FORM_LOCATION_UNKNOWN, null])

  // A submission taken out takes its location with it.
  const [first] = await f.contact.submissions(form.id)
  assert.equal((await f.send('DELETE', CONTACT_FORM_ROUTES.submission(form.id, first!.id), { delete: true })).statusCode, 200)
  assert.equal(await f.prisma.contactFormSubmission.count({ where: { id: first!.id } }), 0)
})

dbTest('a signup form keeps the place of the latest submit', async (t) => {
  const f = await world(t)
  const form = await f.openForm(undefined, { recordLocation: true })
  const email = address()
  await f.submit(form, { EMAIL: email }, { ip: '81.2.69.142' })
  assert.deepEqual((await f.signup(form.id, email))?.location, LONDON)
  await f.forgetAddress(email)
  await f.submit(form, { EMAIL: email }, { ip: '2a00:1028:83a0::1' })
  assert.deepEqual((await f.signup(form.id, email))?.location, BRNO)
  const page = NewsletterSignupPageSchema.parse((await f.get(`${ROOT}/forms/${form.id}/signups`)).json().data)
  assert.deepEqual(page.rows.map((row) => row.location), [BRNO])
  // Signing up again after the form stopped recording leaves no place behind.
  await f.send('PATCH', `${ROOT}/forms/${form.id}`, { recordLocation: false })
  await f.forgetAddress(email)
  await f.submit(form, { EMAIL: email }, { ip: '81.2.69.142' })
  assert.equal((await f.signup(form.id, email))?.location, null)
})

dbTest('a place a visitor writes in a header is never believed', async (t) => {
  const f = await world(t)
  const form = await f.contact.open({ recordLocation: true })
  const forged = { 'cf-connecting-ip': '81.2.69.142', 'x-forwarded-for': '81.2.69.142', 'x-real-ip': '81.2.69.142' }
  await f.contact.post(form, filled(address()), { headers: forged, ip: '192.0.2.1' })
  assert.deepEqual(await f.locationOf(form.id), PUBLIC_FORM_LOCATION_UNKNOWN, 'not through the proxy')
  // Through the proxy, its own last entry counts; what the visitor sent before it does not.
  await f.contact.post(form, filled(address()), {
    headers: { ...forged, 'x-forwarded-for': '81.2.69.142, 2a00:1028:83a0::1' }, ip: PROXY,
  })
  assert.deepEqual(await f.locationOf(form.id), BRNO)
  assert.deepEqual(f.located, ['192.0.2.1', '2a00:1028:83a0::1'])
})

dbTest('the address itself is kept only by its own setting, and is the one the connection or the proxy says', async (t) => {
  const f = await world(t)
  const form = await f.contact.open({ recordIpAddress: true })
  assert.equal(form.recordIpAddress, true)
  assert.equal(form.recordLocation, false)
  const from = async (ip: string, headers?: Record<string, string>) => {
    await f.contact.post(form, filled(address()), { ip, ...(headers ? { headers } : {}) })
    return f.rowOf(form.id)
  }
  const first = await from('81.2.69.142')
  assert.equal(first?.ipAddress, '81.2.69.142')
  assert.equal(first?.location, null, 'the location is a setting of its own')
  assert.deepEqual(f.located, [])
  assert.equal((await from('::ffff:81.2.69.142'))?.ipAddress, '81.2.69.142')
  assert.equal((await from('2a00:1028:83a0::1'))?.ipAddress, '2a00:1028:83a0::1')
  assert.equal((await from('192.0.2.1', { 'x-forwarded-for': '81.2.69.142' }))?.ipAddress, '192.0.2.1', 'forged')
  assert.equal((await from(PROXY, { 'x-forwarded-for': '81.2.69.142, 192.0.2.9' }))?.ipAddress, '192.0.2.9')
  const read = ContactFormSubmissionPageSchema.parse((await f.get(CONTACT_FORM_ROUTES.submissions(form.id))).json().data)
  assert.equal(read.submissions[0]?.ipAddress, '192.0.2.9')

  const signupForm = await f.openForm(undefined, { recordIpAddress: true })
  const email = address()
  await f.submit(signupForm, { EMAIL: email }, { ip: '2a00:1028:83a0::1' })
  assert.equal((await f.signup(signupForm.id, email))?.ipAddress, '2a00:1028:83a0::1')
  const page = NewsletterSignupPageSchema.parse((await f.get(`${ROOT}/forms/${signupForm.id}/signups`)).json().data)
  assert.deepEqual(page.rows.map((row) => [row.ipAddress, row.location]), [['2a00:1028:83a0::1', null]])
})
