import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CONTACT_FORM_PUBLIC_PATHS,
  CONTACT_FORM_ROUTES,
  CONTACT_FORM_WORDS,
  ContactFormPublicSchema,
  ContactFormSchema,
  contactFormHoneypotName,
} from '@nessie/schemas'

import { contactWorld, filled, result, type ContactWorld } from './contact-form-fixture.js'
import { ADMIN, address, ROOT, SITE } from './newsletter-signup-fixture.js'

/**
 * What a contact form does for people with no session
 * (docs/standards/contact-forms.md → "A submit") against real Postgres: the
 * form as the world reads it, a submit in each encoding held to every field
 * kind, the submission and its jobs, the plain post's pages and JSONP, the
 * marketing confirmation link, and the signup forms' protection under the
 * contact buckets.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const words = CONTACT_FORM_WORDS['en-GB']
const refusal = (error: keyof typeof words.errors, field: string | null = null) =>
  ({ field, msg: words.errors[error], result: 'error' })
const solved = async (f: ContactWorld, formId: string, body: Record<string, string | string[]>, issuedAgoMs?: number,
  input: { ip?: string } = {}) =>
  f.contact.post({ id: formId }, { ...body, altcha: await f.altcha(formId, issuedAgoMs) }, input)

dbTest('the form as the world reads it: every field but its property, to any site', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.open({ description: 'We answer within a day.' })
  const response = await f.get(CONTACT_FORM_PUBLIC_PATHS.form(form.id), { origin: SITE })
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['access-control-allow-origin'], '*')
  assert.equal(response.headers['cache-control'], 'no-store')
  const seen = ContactFormPublicSchema.parse(response.json().data)
  assert.equal(seen.accepting, true)
  assert.equal(seen.teamName, 'Customer service')
  assert.equal(JSON.stringify(seen).includes('propertyKey'), false)
  assert.deepEqual(seen.fields.map((field) => field.kind),
    ['email', 'text', 'text', 'phone', 'textarea', 'select', 'radio', 'checkboxes', 'checkbox', 'consent'])
  const missing = await f.get(CONTACT_FORM_PUBLIC_PATHS.form('00000000-0000-4000-8000-000000000000'))
  assert.equal(missing.statusCode, 404)
  assert.equal(missing.json().error.code, 'CONTACT_FORM_NOT_FOUND')
  const challenge = await f.get(CONTACT_FORM_PUBLIC_PATHS.challenge(form.id), { origin: SITE })
  assert.equal(challenge.statusCode, 200)
  assert.equal(challenge.headers['access-control-allow-origin'], '*')
  assert.equal((challenge.json() as { parameters: { data: { form: string } } }).parameters.data.form, form.id)
  const preflight = await f.app.inject({
    method: 'OPTIONS', url: CONTACT_FORM_PUBLIC_PATHS.postJson(form.id),
    headers: { 'access-control-request-method': 'POST', origin: SITE },
  })
  assert.equal(preflight.statusCode, 204)
  assert.equal(preflight.headers['access-control-allow-origin'], '*')
})

dbTest('a submit is kept with every answer, and the worker is told', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.open()
  const email = address()
  const response = await f.contact.post(form, {
    ...filled(` ${email.toUpperCase()} `), NOTAFIELD: 'stray', [contactFormHoneypotName(form.id)]: '',
  }, { headers: { origin: 'https://www.acme-coffee.test' } })
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['access-control-allow-origin'], '*')
  assert.deepEqual(result(response.body), { field: null, msg: words.thanks, result: 'success' })
  const [row] = await f.contact.submissions(form.id)
  assert.ok(row)
  assert.equal(row.email, email)
  assert.equal(row.marketing, 'none')
  assert.equal(row.source, 'embed')
  assert.equal(row.pageOrigin, 'www.acme-coffee.test')
  assert.deepEqual(row.values, {
    ADULT: 'yes', DAYS: ['mon', 'fri'], EMAIL: email, FNAME: 'Jana', LNAME: 'Nováková',
    MESSAGE: 'Do you roast decaf?', SIZE: 'l', TOPIC: 'opt-tea',
  })
  const [job] = await f.contact.submitted(row.id)
  assert.deepEqual(job?.payload, { submissionId: row.id, teamId: f.seed.teamA })
  assert.equal((await f.contact.marketingJobs(row.id)).length, 0)
  // An unticked marketing box records nothing at all.
  assert.equal((await f.consentJobs(email)).length, 0)

  // JSON, as a site posting itself sends it, from no page: its own success message, source api.
  await f.send('PATCH', CONTACT_FORM_ROUTES.form(form.id), { successMessage: 'Thanks, we will write back.' })
  const json = await f.app.inject({
    method: 'POST', url: CONTACT_FORM_PUBLIC_PATHS.postJson(form.id), remoteAddress: f.place(),
    payload: filled(address('petr')),
  })
  assert.deepEqual(result(json.body), { field: null, msg: 'Thanks, we will write back.', result: 'success' })
  assert.equal((await f.contact.submissions(form.id)).at(-1)?.source, 'api')
  const hosted = await f.contact.post(form, filled(address('eva')), { headers: { origin: ADMIN } })
  assert.equal(result(hosted.body).result, 'success')
  assert.equal((await f.contact.submissions(form.id)).at(-1)?.source, 'page')
})

dbTest('a ticked marketing box is pending, with its confirmation email queued', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.open()
  const email = address()
  const response = await f.contact.post(form, { ...filled(email), MARKETING: 'yes' })
  assert.equal(result(response.body).result, 'success')
  const [row] = await f.contact.submissions(form.id)
  assert.equal(row?.marketing, 'pending')
  assert.equal((row?.values as Record<string, unknown>).MARKETING, 'yes')
  const [job] = await f.contact.marketingJobs(row!.id)
  assert.deepEqual(job?.payload, { submissionId: row!.id, teamId: f.seed.teamA })
  // Nothing is said to the CRM until the link is pressed.
  assert.equal((await f.consentJobs(email)).length, 0)
})

dbTest('each field kind is held to what it may take, with the field at fault named', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.open()
  const refused = async (body: Record<string, string | string[]>, expected: ReturnType<typeof refusal>) => {
    assert.deepEqual(result((await f.contact.post(form, body)).body), expected)
  }
  const base = filled(address())
  await refused({ ...base, EMAIL: 'not an address' }, refusal('email', 'EMAIL'))
  await refused({ ...base, EMAIL: ['jana@example.com', 'eva@example.com'] }, refusal('email', 'EMAIL'))
  await refused({ ...base, FNAME: '  ' }, refusal('required', 'FNAME'))
  await refused({ ...base, MESSAGE: '' }, refusal('required', 'MESSAGE'))
  await refused({ ...base, MESSAGE: 'x'.repeat(5_001) }, refusal('tooLong', 'MESSAGE'))
  await refused({ ...base, LNAME: 'x'.repeat(501) }, refusal('tooLong', 'LNAME'))
  await refused({ ...base, TOPIC: 'opt-juice' }, refusal('required', 'TOPIC'))
  await refused({ ...base, SIZE: ['s', 'l'] }, refusal('required', 'SIZE'))
  await refused({ ...base, SIZE: '' }, refusal('required', 'SIZE'))
  await refused({ ...base, DAYS: ['mon', 'sun'] }, refusal('required', 'DAYS'))
  await refused({ ...base, ADULT: '' }, refusal('required', 'ADULT'))
  await refused({ ...base, ADULT: 'no' }, refusal('required', 'ADULT'))
  await refused({ ...base, MARKETING: 'on' }, refusal('required', 'MARKETING'))
  // A message longer than any form sends is not a form's post.
  await refused({ ...base, MESSAGE: 'x'.repeat(10_001) }, refusal('failed'))
  assert.equal((await f.contact.submissions(form.id)).length, 0)

  // A single tick box value, a choice left empty and an unticked marketing box are all fine.
  const email = address()
  const rest = { ...base, DAYS: 'fri', EMAIL: email, TOPIC: '' }
  assert.equal(result((await f.contact.post(form, rest)).body).result, 'success')
  assert.deepEqual((await f.contact.submissions(form.id))[0]?.values, {
    ADULT: 'yes', DAYS: ['fri'], EMAIL: email, FNAME: 'Jana', LNAME: 'Nováková', MESSAGE: 'Do you roast decaf?', SIZE: 'l',
  })
})

dbTest('a filled honeypot is answered as a success and nothing is kept', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.open()
  const response = await f.contact.post(form, { ...filled(address()), [contactFormHoneypotName(form.id)]: 'http://spam.test' })
  assert.equal(result(response.body).result, 'success')
  assert.equal((await f.contact.submissions(form.id)).length, 0)
})

dbTest('a form with no list takes nobody, and says so in its words', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.open({ language: 'de' })
  await f.prisma.commsContactList.delete({ where: { id: form.listId! } })
  const response = await f.contact.post(form, filled(address()))
  assert.deepEqual(result(response.body), {
    field: null, msg: CONTACT_FORM_WORDS.de.errors.notAccepting, result: 'error',
  })
  const missing = await f.contact.post({ id: '00000000-0000-4000-8000-000000000000' }, filled(address()))
  assert.deepEqual(result(missing.body), refusal('notAccepting'))
})

dbTest('a plain form post lands on the form’s own page or the hosted ones', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.open()
  const email = address()
  const sent = await f.contact.post(form, filled(email), { kind: 'plain' })
  assert.equal(sent.statusCode, 303)
  const landing = new URL(String(sent.headers.location))
  assert.equal(`${landing.origin}${landing.pathname}`, `${ADMIN}${CONTACT_FORM_PUBLIC_PATHS.sentPage(form.id)}`)
  assert.equal(landing.searchParams.get('email'), email)
  const wrong = await f.contact.post(form, { ...filled(address()), MESSAGE: '' }, { kind: 'plain' })
  const back = new URL(String(wrong.headers.location))
  assert.equal(`${back.origin}${back.pathname}`, `${ADMIN}${CONTACT_FORM_PUBLIC_PATHS.page(form.id)}`)
  assert.equal(back.searchParams.get('error'), 'required')
  assert.equal(back.searchParams.get('field'), 'MESSAGE')

  await f.send('PATCH', CONTACT_FORM_ROUTES.form(form.id), { redirectUrl: 'https://www.acme-coffee.test/thanks' })
  const own = await f.contact.post(form, filled(address()), { kind: 'plain' })
  assert.equal(own.headers.location, 'https://www.acme-coffee.test/thanks')
  const nameless = await f.app.inject({ method: 'POST', url: '/api/contact/post', payload: {} })
  assert.equal(nameless.statusCode, 400)
})

dbTest('JSONP answers the same as a script, under a callback that is only a name', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.open()
  const query = new URLSearchParams({ ...filled(address()) as Record<string, string>, c: 'jQuery_1' })
  query.delete('DAYS')
  query.append('DAYS', 'mon')
  query.append('DAYS', 'fri')
  const response = await f.app.inject({
    method: 'GET', url: `${CONTACT_FORM_PUBLIC_PATHS.postJson(form.id)}&${query.toString()}`, remoteAddress: f.place(),
  })
  assert.equal(response.statusCode, 200)
  assert.match(String(response.headers['content-type']), /^application\/javascript/)
  assert.equal(response.body, `/**/jQuery_1(${JSON.stringify({ field: null, msg: words.thanks, result: 'success' })});`)
  assert.deepEqual(((await f.contact.submissions(form.id))[0]?.values as { DAYS: string[] }).DAYS, ['mon', 'fri'])
  const code = await f.app.inject({ method: 'GET', url: `${CONTACT_FORM_PUBLIC_PATHS.postJson(form.id)}&c=alert(1)` })
  assert.equal(code.statusCode, 400)
})

dbTest('the marketing link confirms once, from contact_form, and HEAD changes nothing', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.open()
  const email = address()
  await f.contact.post(form, { ...filled(email), MARKETING: 'yes' })
  const [row] = await f.contact.submissions(form.id)
  const token = f.contact.token(row!.id)
  // The person had once left every newsletter; confirming is their own subscribe again.
  await f.prisma.newsletterSuppression.create({ data: {
    email, kind: 'unsubscribed', organizationId: f.seed.organizationId, scopeKey: 'all', teamId: f.seed.teamA,
  } })

  const peek = await f.app.inject({ method: 'HEAD', url: CONTACT_FORM_PUBLIC_PATHS.confirm(token) })
  assert.equal(peek.statusCode, 302)
  assert.equal((await f.prisma.contactFormSubmission.findUniqueOrThrow({ where: { id: row!.id } })).marketing, 'pending')

  const pressed = await f.get(CONTACT_FORM_PUBLIC_PATHS.confirm(token))
  assert.equal(pressed.statusCode, 302)
  const landing = new URL(String(pressed.headers.location))
  assert.equal(`${landing.origin}${landing.pathname}`, `${ADMIN}${CONTACT_FORM_PUBLIC_PATHS.confirmedPage(form.id)}`)
  assert.equal(landing.searchParams.get('email'), email)
  const confirmed = await f.prisma.contactFormSubmission.findUniqueOrThrow({ where: { id: row!.id } })
  assert.equal(confirmed.marketing, 'confirmed')
  assert.ok(confirmed.marketingConfirmedAt)
  assert.equal(await f.prisma.newsletterSuppression.count({ where: { email, teamId: f.seed.teamA } }), 0)
  const jobs = await f.consentJobs(email)
  assert.equal(jobs.length, 1)
  assert.deepEqual({ ...(jobs[0]?.payload as Record<string, unknown>), at: undefined }, {
    at: undefined, email, source: 'contact_form', state: 'confirmed', submissionId: row!.id, teamId: f.seed.teamA,
  })

  const again = await f.get(CONTACT_FORM_PUBLIC_PATHS.confirm(token))
  assert.equal(again.headers.location, pressed.headers.location)
  assert.equal((await f.consentJobs(email)).length, 1, 'pressed again, nothing more is said')

  await f.prisma.contactFormSubmission.update({ where: { id: row!.id }, data: { marketing: 'lapsed' } })
  const lapsed = await f.get(CONTACT_FORM_PUBLIC_PATHS.confirm(token))
  assert.equal(lapsed.headers.location, `${ADMIN}${CONTACT_FORM_PUBLIC_PATHS.invalidPage(form.id)}`)
  const forged = await f.get(CONTACT_FORM_PUBLIC_PATHS.confirm(`${token.slice(0, -2)}xx`))
  assert.equal(forged.statusCode, 404)
  // A signup's token names nobody here.
  const signupToken = f.token(row!.id)
  assert.equal((await f.get(CONTACT_FORM_PUBLIC_PATHS.confirm(signupToken))).statusCode, 404)
})

dbTest('the signup forms’ protection, under the contact buckets', async (t) => {
  const f = await contactWorld(t, { rules: {
    contactSubmitForm: { max: 5, windowMs: 3_600_000 }, contactSubmitPlainIp: { max: 1, windowMs: 60_000 },
  } })
  const form = await f.contact.open()
  const ip = f.place()
  assert.equal(result((await f.contact.post(form, filled(address()), { ip })).body).result, 'success')
  assert.deepEqual(result((await f.contact.post(form, filled(address()), { ip })).body), refusal('tooMany'))
  // A solved challenge is counted apart; it is spent once and refused when too quick.
  const altcha = await f.altcha(form.id)
  assert.equal(result((await f.contact.post(form, { ...filled(address()), altcha }, { ip })).body).result, 'success')
  assert.deepEqual(result((await f.contact.post(form, { ...filled(address()), altcha })).body), refusal('challenge'))
  assert.deepEqual(result((await solved(f, form.id, filled(address()), 1_000)).body), refusal('challenge'))
  const fast = address()
  assert.equal(result((await solved(f, form.id, filled(fast), 4_000)).body).result, 'success')
  assert.deepEqual((await f.prisma.contactFormSubmission.findFirst({ where: { email: fast } }))?.flags, ['fast'])
  // The form's hour is spent; a signup form's limits are its own.
  assert.deepEqual(result((await f.contact.post(form, filled(address()))).body), refusal('tooMany'))
  const signup = await f.openForm()
  assert.equal(result((await f.submit(signup, { EMAIL: address() })).body).result, 'success')
})

dbTest('one address is sent a marketing confirmation once in five minutes; writing in is never limited by it', async (t) => {
  const f = await contactWorld(t)
  const form = await f.contact.open()
  const email = address()
  assert.equal(result((await f.contact.post(form, { ...filled(email), MARKETING: 'yes' })).body).result, 'success')
  assert.deepEqual(result((await f.contact.post(form, { ...filled(email), MARKETING: 'yes' })).body), refusal('tooMany'))
  assert.equal(result((await f.contact.post(form, filled(email))).body).result, 'success')
  const kept = await f.contact.submissions(form.id)
  assert.deepEqual(kept.map((row) => row.marketing), ['pending', 'none'])
  assert.deepEqual(kept[1]?.flags, ['repeated'])
  const throwaway = `jana-${Date.now()}@mailinator.com`
  await f.contact.post(form, filled(throwaway))
  assert.deepEqual((await f.prisma.contactFormSubmission.findFirst({ where: { email: throwaway } }))?.flags, ['disposable'])
})

dbTest('a form asking for Turnstile takes only a verified token', async (t) => {
  const f = await contactWorld(t)
  await f.send('PUT', `${ROOT}/settings`, {
    challenge: { provider: 'turnstile', secret: 'turnstile-secret', siteKey: '0x4AAAAAAAsite' },
  })
  const form = await f.contact.open({ challenge: true })
  const seen = ContactFormPublicSchema.parse((await f.get(CONTACT_FORM_PUBLIC_PATHS.form(form.id))).json().data)
  assert.deepEqual(seen.challenge, { provider: 'turnstile', siteKey: '0x4AAAAAAAsite' })
  assert.deepEqual(result((await f.contact.post(form, filled(address()))).body), refusal('challenge'))
  f.siteverify.answer = { hostname: new URL(SITE).host, success: true }
  const passed = await solved(f, form.id, { ...filled(address()), 'cf-turnstile-response': 'token-1' })
  assert.equal(result(passed.body).result, 'success')
  assert.equal(f.siteverify.asked[0]?.body.get('response'), 'token-1')
  f.siteverify.answer = { success: false }
  assert.deepEqual(result((await solved(f, form.id, { ...filled(address()), 'cf-turnstile-response': 't' })).body),
    refusal('challenge'))
  // Removing the team's provider takes the challenge off its contact forms too.
  assert.equal((await f.send('PUT', `${ROOT}/settings`, { challenge: null })).statusCode, 200)
  assert.equal((await f.prisma.contactForm.findUniqueOrThrow({ where: { id: form.id } })).challenge, false)
})

dbTest('a page that loads the snippet says where the form is live, twenty sites in the order first seen', async (t) => {
  const f = await contactWorld(t, { rules: { contactChallengeIp: { max: 100, windowMs: 60_000 } } })
  const form = await f.contact.open()
  const load = (headers: Record<string, string>) => f.app.inject({
    method: 'GET', url: CONTACT_FORM_PUBLIC_PATHS.challenge(form.id), headers, remoteAddress: f.place(),
  })
  await load({ origin: ADMIN })
  const read = async () => ContactFormSchema.parse((await f.get(CONTACT_FORM_ROUTES.form(form.id))).json().data)
  assert.equal((await read()).installation, null, 'Nessie’s own page does not count')
  await load({ origin: SITE })
  await f.contact.post(form, filled(address()), { headers: { origin: 'https://blog.acme-coffee.test' } })
  assert.deepEqual((await read()).installation?.origins, [SITE, 'https://blog.acme-coffee.test'])
  for (let site = 0; site < 20; site += 1) await load({ origin: `https://site-${site}.test` })
  const { installation } = await read()
  assert.equal(installation?.origins.length, 20)
  assert.equal(installation?.origins[0], SITE)
  assert.equal(installation?.origins.at(-1), 'https://site-17.test')
})

dbTest('the challenge route answers a place only so often', async (t) => {
  const f = await contactWorld(t, { rules: { contactChallengeIp: { max: 1, windowMs: 60_000 } } })
  const form = await f.contact.open()
  const ip = f.place()
  const load = () => f.app.inject({ method: 'GET', url: CONTACT_FORM_PUBLIC_PATHS.challenge(form.id), remoteAddress: ip })
  assert.equal((await load()).statusCode, 200)
  assert.equal((await load()).statusCode, 429)
})
