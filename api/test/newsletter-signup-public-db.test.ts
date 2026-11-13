import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NEWSLETTER_SIGNUP_PUBLIC_PATHS,
  NEWSLETTER_SIGNUP_WORDS,
  NewsletterSignupConfirmationJobSchema,
  NewsletterSignupFormPublicSchema,
  NewsletterSubscribeResultSchema,
  newsletterSignupHoneypotName,
} from '@nessie/schemas'

import { ORIGIN } from './comms-contacts-fixture.js'
import { ADMIN, address, FIELDS, ROOT, SITE, signupWorld } from './newsletter-signup-fixture.js'

/**
 * What a signup form does for people with no session
 * (docs/standards/newsletter-signup-forms.md), against real Postgres:
 * the form as the world reads it, a submit in each of its encodings and every
 * refusal in the form's own words, the row per address, and the CORS that
 * lets any site read and post while every other route keeps its allow-list.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const result = (body: string) => NewsletterSubscribeResultSchema.parse(JSON.parse(body))

dbTest('the form as the world reads it: no CRM, no cache, any site', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm(FIELDS, { description: 'Monthly, never more.' })
  const response = await f.get(NEWSLETTER_SIGNUP_PUBLIC_PATHS.form(form.id), { origin: SITE })
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.equal(response.headers['access-control-allow-origin'], '*')
  assert.equal(response.headers['access-control-allow-credentials'], undefined)
  const seen = NewsletterSignupFormPublicSchema.parse(response.json().data)
  assert.equal(seen.accepting, true)
  assert.equal(seen.brandName, form.title)
  assert.equal(Object.hasOwn(seen, 'teamName'), false)
  assert.equal(seen.description, 'Monthly, never more.')
  assert.equal(JSON.stringify(seen).includes('propertyKey'), false)
  assert.deepEqual(seen.fields.map((field) => field.tag), ['EMAIL', 'FNAME', 'LNAME', 'TOPIC'])

  const closed = await f.form()
  const blocked = NewsletterSignupFormPublicSchema.parse(
    (await f.get(NEWSLETTER_SIGNUP_PUBLIC_PATHS.form(closed.id))).json().data,
  )
  assert.equal(blocked.accepting, false)
  const missing = await f.get(NEWSLETTER_SIGNUP_PUBLIC_PATHS.form('00000000-0000-4000-8000-000000000000'))
  assert.equal(missing.statusCode, 404)
  assert.equal(missing.json().error.code, 'NEWSLETTER_FORM_NOT_FOUND')
  assert.equal((await f.get('/api/newsletter/forms/not-a-form/public')).statusCode, 404)
})

dbTest('a submit keeps one pending row, queues its confirmation and says so in the form’s words', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm(FIELDS, { language: 'de' })
  const email = address()
  const response = await f.submit(form, {
    EMAIL: ` ${email.toUpperCase()} `, FNAME: ' Jana ', LNAME: 'Nováková', TOPIC: 'opt-coffee', subscribe: 'Anmelden',
    UNKNOWN: 'ignored', [newsletterSignupHoneypotName(form.id)]: '',
  }, { headers: { origin: 'https://www.acme-coffee.test' } })
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['access-control-allow-origin'], '*')
  assert.deepEqual(result(response.body), {
    field: null, msg: NEWSLETTER_SIGNUP_WORDS.de.almostFinished, result: 'success',
  })
  const row = await f.signup(form.id, email)
  assert.ok(row)
  assert.equal(row.state, 'pending')
  assert.equal(row.source, 'embed')
  assert.equal(row.pageOrigin, 'www.acme-coffee.test')
  assert.equal(row.confirmationCount, 1)
  assert.deepEqual(row.values, { EMAIL: email, FNAME: 'Jana', LNAME: 'Nováková', TOPIC: 'opt-coffee' })
  const [job] = await f.confirmations(row.id)
  assert.equal(job?.idempotencyKey, `newsletter-signup-confirm:${row.id}:1`)
  assert.deepEqual(NewsletterSignupConfirmationJobSchema.parse(job?.payload), { count: 1, signupId: row.id })
  // Their own act, told to the CRM at once: they gave the address and have not confirmed it.
  const consent = await f.consentJobs(email)
  assert.equal(consent.length, 1)
  assert.ok(row.currentAttemptId)
  assert.deepEqual({ ...(consent[0]?.payload as object), at: undefined }, {
    at: undefined, attemptId: row.currentAttemptId, email, formId: form.id, signupId: row.id,
    source: 'signup_form', state: 'not_confirmed',
    teamId: f.seed.teamA,
  })
  assert.match(String(consent[0]?.idempotencyKey), new RegExp(`^newsletter-consent:${f.seed.teamA}:[0-9a-f]{16}:`))
})

dbTest('the form’s own success message, JSON bodies, and the hosted page as the source', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm(undefined, { successMessage: 'Nearly there — check your inbox.' })
  const email = address()
  const response = await f.submit(form, { EMAIL: email }, { headers: { origin: ADMIN }, kind: 'json' })
  assert.equal(result(response.body).msg, 'Nearly there — check your inbox.')
  const row = await f.signup(form.id, email)
  assert.equal(row?.source, 'hosted')
  assert.equal(row?.pageOrigin, new URL(ADMIN).host)
})

dbTest('a filled honeypot is answered as a success and nothing is kept', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm()
  const email = address('bot')
  const response = await f.submit(form, { EMAIL: email, [newsletterSignupHoneypotName(form.id)]: 'http://spam.test' })
  assert.equal(result(response.body).result, 'success')
  assert.equal(await f.signup(form.id, email), null)
  assert.equal((await f.consentJobs(email)).length, 0)
})

dbTest('each refusal is the fixed words for it, with the field at fault', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm(FIELDS, { language: 'cs' })
  const errors = NEWSLETTER_SIGNUP_WORDS.cs.errors
  const refused = async (body: Record<string, string>, msg: string, field: string | null) => {
    const response = await f.submit(form, body)
    assert.equal(response.statusCode, 200)
    assert.deepEqual(result(response.body), { field, msg, result: 'error' })
  }
  await refused({ EMAIL: 'not an address', FNAME: 'Jana' }, errors.email, 'EMAIL')
  await refused({ EMAIL: 'jana@example.test\r\nBcc: x@example.test', FNAME: 'Jana' }, errors.email, 'EMAIL')
  await refused({ EMAIL: address() }, errors.required, 'FNAME')
  await refused({ EMAIL: address(), FNAME: '   ' }, errors.required, 'FNAME')
  await refused({ EMAIL: address(), FNAME: 'x'.repeat(501) }, errors.required, 'FNAME')
  await refused({ EMAIL: address(), FNAME: 'Jana', TOPIC: 'opt-tea' }, errors.required, 'TOPIC')
  // A body no form posts is a failure to say anything, not a person's mistake.
  const odd = await f.app.inject({ method: 'POST', url: NEWSLETTER_SIGNUP_PUBLIC_PATHS.postJson(form.id),
    remoteAddress: f.place(), payload: { EMAIL: ['two', 'values'] } })
  assert.deepEqual(result(odd.body), { field: null, msg: errors.failed, result: 'error' })
  // A form that takes nobody, and one that is not there, are the same refusal.
  const closed = await f.form({}, { language: 'cs' })
  await (async () => {
    const response = await f.submit(closed, { EMAIL: address() })
    assert.deepEqual(result(response.body), { field: null, msg: errors.notAccepting, result: 'error' })
  })()
  const nowhere = await f.app.inject({ method: 'POST', url: '/api/newsletter/subscribe/post-json?f=nope',
    remoteAddress: f.place(), payload: { EMAIL: address() } })
  assert.equal(nowhere.statusCode, 200)
  assert.equal(result(nowhere.body).msg, NEWSLETTER_SIGNUP_WORDS['en-GB'].errors.notAccepting)
})

dbTest('JSONP answers the same as a script, under a callback that is only a name', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm()
  const email = address()
  const response = await f.app.inject({
    method: 'GET', remoteAddress: f.place(),
    url: `/api/newsletter/subscribe/post-json?f=${form.id}&c=jQuery3600_17&EMAIL=${encodeURIComponent(email)}&_=1`,
  })
  assert.equal(response.statusCode, 200)
  assert.match(String(response.headers['content-type']), /^application\/javascript/)
  const match = /^\/\*\*\/jQuery3600_17\((.*)\);$/.exec(response.body)
  assert.ok(match, response.body)
  assert.equal(result(match[1]!).result, 'success')
  assert.equal((await f.signup(form.id, email))?.state, 'pending')

  const code = await f.app.inject({ method: 'GET', remoteAddress: f.place(),
    url: `/api/newsletter/subscribe/post-json?f=${form.id}&c=alert(1)&EMAIL=${encodeURIComponent(address())}` })
  assert.equal(code.statusCode, 400)
  assert.equal(code.json().error.field, 'c')
})

dbTest('a plain form post lands on the hosted pages that say what happened', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm(FIELDS)
  const post = (body: Record<string, string>, formId = form.id) => f.app.inject({
    method: 'POST', url: `/api/newsletter/subscribe/post?f=${formId}`, remoteAddress: f.place(),
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE },
    payload: new URLSearchParams(body).toString(),
  })
  const email = address()
  const sent = await post({ EMAIL: email, FNAME: 'Jana' })
  assert.equal(sent.statusCode, 303)
  const landing = new URL(String(sent.headers.location))
  assert.equal(`${landing.origin}${landing.pathname}`, `${ADMIN}${NEWSLETTER_SIGNUP_PUBLIC_PATHS.sentPage(form.id)}`)
  assert.equal(landing.searchParams.get('email'), email)

  const missing = new URL(String((await post({ EMAIL: address() })).headers.location))
  assert.equal(missing.pathname, NEWSLETTER_SIGNUP_PUBLIC_PATHS.page(form.id))
  assert.equal(missing.searchParams.get('error'), 'required')
  assert.equal(missing.searchParams.get('field'), 'FNAME')

  await f.prisma.newsletterSignup.updateMany({ where: { email, formId: form.id }, data: { state: 'confirmed' } })
  const again = new URL(String((await post({ EMAIL: email, FNAME: 'Jana' })).headers.location))
  assert.equal(again.pathname, NEWSLETTER_SIGNUP_PUBLIC_PATHS.sentPage(form.id))
  assert.equal(again.searchParams.get('already'), '1')
  assert.equal((await post({ EMAIL: email }, 'nope')).statusCode, 400)
})

dbTest('one row per address: pending again waits, expired starts over, confirmed is already in', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm()
  const email = address()
  await f.submit(form, { EMAIL: email })
  const first = await f.signup(form.id, email)
  assert.ok(first)
  // One confirmation email per address per five minutes: a second submit is too many, and changes nothing.
  const soon = await f.submit(form, { EMAIL: email })
  assert.deepEqual(result(soon.body), {
    field: null, msg: NEWSLETTER_SIGNUP_WORDS['en-GB'].errors.tooMany, result: 'error',
  })
  assert.equal((await f.signup(form.id, email))?.confirmationCount, 1)

  // Expired, and the address's window has passed: a new signup on the same row.
  await f.prisma.newsletterSignup.update({ where: { id: first.id }, data: {
    createdAt: new Date(Date.now() - 40 * 86_400_000), state: 'expired',
  } })
  await f.forgetAddress(email)
  const revived = await f.submit(form, { EMAIL: email })
  assert.equal(result(revived.body).result, 'success')
  const row = await f.signup(form.id, email)
  assert.equal(row?.state, 'pending')
  assert.equal(row?.confirmationCount, 2)
  assert.ok(row && row.createdAt.getTime() > Date.now() - 60_000)
  assert.deepEqual((await f.confirmations(first.id)).map((job) => job.idempotencyKey),
    [`newsletter-signup-confirm:${first.id}:1`, `newsletter-signup-confirm:${first.id}:2`])
  assert.equal((await f.consentJobs(email)).length, 2)

  await f.prisma.newsletterSignup.update({ where: { id: first.id }, data: { state: 'added' } })
  const added = await f.submit(form, { EMAIL: email })
  assert.deepEqual(result(added.body), {
    field: null, msg: NEWSLETTER_SIGNUP_WORDS['en-GB'].alreadySubscribed, result: 'success',
  })
  assert.equal((await f.confirmations(first.id)).length, 2)
})

dbTest('a bounced address is refused; an unsubscribed one may sign up again', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm()
  const bounced = address('gone')
  await f.prisma.newsletterSuppression.create({ data: {
    email: bounced, kind: 'bounced', organizationId: f.seed.organizationId, scopeKey: 'all', teamId: f.seed.teamA,
  } })
  const refused = await f.submit(form, { EMAIL: bounced })
  assert.deepEqual(result(refused.body), {
    field: 'EMAIL', msg: NEWSLETTER_SIGNUP_WORDS['en-GB'].errors.email, result: 'error',
  })
  assert.equal(await f.signup(form.id, bounced), null)

  const left = address('left')
  await f.prisma.newsletterSuppression.create({ data: {
    email: left, kind: 'unsubscribed', organizationId: f.seed.organizationId, scopeKey: 'all', teamId: f.seed.teamA,
  } })
  assert.equal(result((await f.submit(form, { EMAIL: left })).body).result, 'success')
})

dbTest('the confirmation link confirms once, lifts the person’s own stops, and HEAD changes nothing', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm()
  const otherList = await f.list('Workshops')
  const email = address()
  await f.submit(form, { EMAIL: email })
  const row = await f.signup(form.id, email)
  assert.ok(row)
  for (const [kind, scopeKey] of [['unsubscribed', 'all'], ['unsubscribed', form.listId], ['unsubscribed', otherList.id],
    ['bounced', 'all']] as const) {
    await f.prisma.newsletterSuppression.create({ data: {
      email, kind, organizationId: f.seed.organizationId, scopeKey: scopeKey!, teamId: f.seed.teamA,
      listId: scopeKey === 'all' ? null : scopeKey,
    } })
  }
  const url = NEWSLETTER_SIGNUP_PUBLIC_PATHS.confirm(f.token(row.currentAttemptId!))

  const checked = await f.app.inject({ method: 'HEAD', url })
  assert.equal(checked.statusCode, 302)
  assert.equal((await f.signup(form.id, email))?.state, 'pending')

  const pressed = await f.get(url)
  assert.equal(pressed.statusCode, 302)
  assert.equal(pressed.headers['cache-control'], 'no-store')
  const landing = new URL(String(pressed.headers.location))
  assert.equal(`${landing.origin}${landing.pathname}`, `${ADMIN}${NEWSLETTER_SIGNUP_PUBLIC_PATHS.confirmedPage(form.id)}`)
  assert.equal(landing.searchParams.get('email'), email)
  const confirmed = await f.signup(form.id, email)
  assert.equal(confirmed?.state, 'confirmed')
  assert.ok(confirmed?.confirmedAt)
  const stops = await f.prisma.newsletterSuppression.findMany({ where: { email, teamId: f.seed.teamA } })
  assert.deepEqual(stops.map((stop) => `${stop.kind}:${stop.scopeKey}`).sort(),
    ['bounced:all', `unsubscribed:${otherList.id}`])
  const consent = (await f.consentJobs(email)).map((job) => (job.payload as { state: string }).state)
  assert.deepEqual(consent, ['not_confirmed', 'confirmed'])

  // Pressed again: the same landing, and nothing more told to anybody.
  assert.equal((await f.get(url)).statusCode, 302)
  assert.equal((await f.consentJobs(email)).length, 2)

  // A landing page of the team's own.
  await f.send('PATCH', `${ROOT}/forms/${form.id}`, { redirectUrl: 'https://www.acme-coffee.test/welcome' })
  assert.equal((await f.get(url)).headers.location, 'https://www.acme-coffee.test/welcome')

  await f.prisma.newsletterSignup.update({ where: { id: row.id }, data: { state: 'expired' } })
  const expired = await f.get(url)
  assert.equal(expired.headers.location, `${ADMIN}${NEWSLETTER_SIGNUP_PUBLIC_PATHS.invalidPage(form.id)}`)
  const forged = await f.get(NEWSLETTER_SIGNUP_PUBLIC_PATHS.confirm(`${f.token(row.currentAttemptId!)}x`))
  assert.equal(forged.statusCode, 404)
  assert.equal(forged.json().error.code, 'NEWSLETTER_SIGNUP_LINK_INVALID')
})

dbTest('any site may post to a form; every other route keeps the API’s allow-list', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm()
  const preflight = await f.app.inject({
    method: 'OPTIONS', url: NEWSLETTER_SIGNUP_PUBLIC_PATHS.postJson(form.id),
    headers: { 'access-control-request-headers': 'content-type', 'access-control-request-method': 'POST', origin: SITE },
  })
  assert.equal(preflight.statusCode, 204)
  assert.equal(preflight.headers['access-control-allow-origin'], '*')
  assert.equal(preflight.headers['access-control-allow-headers'], 'content-type')
  assert.match(String(preflight.headers['access-control-allow-methods']), /POST/)
  assert.equal(preflight.headers['access-control-allow-credentials'], undefined)

  // The team's own routes answer a foreign site with nothing it may read, and refuse its preflight.
  const foreign = await f.get(`${ROOT}/forms`, { origin: SITE })
  assert.equal(foreign.headers['access-control-allow-origin'], undefined)
  const foreignPreflight = await f.app.inject({
    method: 'OPTIONS', url: `${ROOT}/forms/${form.id}`,
    headers: { 'access-control-request-method': 'PATCH', origin: SITE },
  })
  assert.notEqual(foreignPreflight.statusCode, 204)
  assert.equal(foreignPreflight.headers['access-control-allow-origin'], undefined)
  const allowed = await f.get(`${ROOT}/forms`, { origin: ORIGIN })
  assert.equal(allowed.headers['access-control-allow-origin'], ORIGIN)
  assert.equal(allowed.headers['access-control-allow-credentials'], 'true')
})

dbTest('twenty submits a minute from one place, six hundred an hour to one form', async (t) => {
  const f = await signupWorld(t, { rules: {
    newsletterSubscribeForm: { max: 3, windowMs: 3_600_000 }, newsletterSubscribePlainIp: { max: 2, windowMs: 60_000 },
  } })
  const tooMany = NEWSLETTER_SIGNUP_WORDS['en-GB'].errors.tooMany
  const form = await f.openForm()
  const ip = f.place()
  assert.equal(result((await f.submit(form, { EMAIL: address() }, { ip })).body).result, 'success')
  assert.equal(result((await f.submit(form, { EMAIL: address() }, { ip })).body).result, 'success')
  const third = address()
  assert.equal(result((await f.submit(form, { EMAIL: third }, { ip })).body).msg, tooMany)
  assert.equal(await f.signup(form.id, third), null)
  // Another place still reaches the form, until the form's own hour is spent.
  assert.equal(result((await f.submit(form, { EMAIL: address() })).body).result, 'success')
  assert.equal(result((await f.submit(form, { EMAIL: address() })).body).msg, tooMany)
  const other = await f.openForm()
  assert.equal(result((await f.submit(other, { EMAIL: address() })).body).result, 'success')
})

dbTest('consent keeps its submitted list and fields; expired links never revive on resubmission', async (t) => {
  const f = await signupWorld(t), form = await f.openForm(), email = address()
  assert.equal(result((await f.submit(form, { EMAIL: email })).body).result, 'success')
  const first = (await f.signup(form.id, email))!
  const attempt = await f.prisma.newsletterSignupAttempt.findUniqueOrThrow({ where: { id: first.currentAttemptId! } })
  const other = await f.list('Different consent target')
  await f.prisma.newsletterSignupForm.update({ where: { id: form.id }, data: { listId: other.id } })
  assert.equal((await f.get(NEWSLETTER_SIGNUP_PUBLIC_PATHS.confirm(f.token(attempt.id)))).statusCode, 302)
  assert.equal((await f.signup(form.id, email))!.state, 'confirmed')
  const jobs = await f.consentJobs(email)
  assert.equal((jobs.at(-1)!.payload as { attemptId: string }).attemptId, attempt.id)
  assert.equal(attempt.listId, form.listId)
  assert.deepEqual((await f.prisma.newsletterSignupAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).fields,
    attempt.fields)
  await f.prisma.newsletterSignup.update({ where: { id: first.id }, data: {
    createdAt: new Date(Date.now() - 40 * 86_400_000), state: 'expired',
  } })
  await f.forgetAddress(email)
  assert.equal(result((await f.submit(form, { EMAIL: email })).body).result, 'success')
  const next = (await f.signup(form.id, email))!
  assert.notEqual(next.currentAttemptId, attempt.id)
  assert.equal((await f.prisma.newsletterSignupAttempt.findUniqueOrThrow({
    where: { id: next.currentAttemptId! },
  })).listId, other.id)
  assert.equal((await f.get(NEWSLETTER_SIGNUP_PUBLIC_PATHS.confirm(f.token(attempt.id)))).statusCode, 404)
  assert.equal((await f.signup(form.id, email))!.state, 'pending')
})
