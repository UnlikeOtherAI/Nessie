import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NEWSLETTER_SIGNUP_PUBLIC_PATHS,
  NEWSLETTER_SIGNUP_WORDS,
  NewsletterSettingsSchema,
  NewsletterSignupFormPublicSchema,
  NewsletterSignupPageSchema,
  NewsletterSubscribeResultSchema,
} from '@nessie/schemas'

import { address, ROOT, SITE, signupWorld, type SignupWorld } from './newsletter-signup-fixture.js'

/**
 * Keeping public forms clean (docs/standards/newsletter-signup-forms.md → "Keeping the
 * forms clean"), layer by layer against real Postgres: the proof of work and
 * its single use and fill floor, the limits for script and plain posts, the
 * daily confirmation cap, the flags, the team's own managed challenge with its
 * sealed secret, and siteverify answered by a stub.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const words = NEWSLETTER_SIGNUP_WORDS['en-GB']
const result = (body: string) => NewsletterSubscribeResultSchema.parse(JSON.parse(body))
const refusedChallenge = { field: null, msg: words.errors.challenge, result: 'error' }

const submitSolved = async (f: SignupWorld, formId: string, body: Record<string, string>, issuedAgoMs?: number,
  input: { headers?: Record<string, string>; ip?: string } = {}) =>
  f.submit({ id: formId }, { ...body, altcha: await f.altcha(formId, issuedAgoMs) }, input)

dbTest('the challenge route hands any site a signed ALTCHA challenge for the form', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm()
  const response = await f.get(NEWSLETTER_SIGNUP_PUBLIC_PATHS.challenge(form.id), { origin: SITE })
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['access-control-allow-origin'], '*')
  assert.equal(response.headers['cache-control'], 'no-store')
  const challenge = response.json() as { parameters: Record<string, unknown>; signature: string }
  assert.equal(challenge.parameters.algorithm, 'PBKDF2/SHA-256')
  assert.equal(challenge.parameters.cost, 5000)
  assert.equal((challenge.parameters.data as { form: string }).form, form.id)
  const expiresAt = Number(challenge.parameters.expiresAt) * 1000
  assert.ok(Math.abs(expiresAt - (Date.now() + 600_000)) < 60_000)
  assert.ok(challenge.signature)
  const missing = await f.get(NEWSLETTER_SIGNUP_PUBLIC_PATHS.challenge('00000000-0000-4000-8000-000000000000'))
  assert.equal(missing.statusCode, 404)
})

dbTest('a solution is spent once, after three seconds, for its own form, before it expires', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm()
  const other = await f.openForm()
  const email = address()
  const altcha = await f.altcha(form.id)
  assert.equal(result((await f.submit(form, { EMAIL: email, altcha })).body).result, 'success')
  assert.deepEqual((await f.signup(form.id, email))?.flags, [])
  // Handed in again, by anybody, it is spent.
  assert.deepEqual(result((await f.submit(form, { EMAIL: address(), altcha })).body), refusedChallenge)

  const quick = address()
  assert.deepEqual(result((await submitSolved(f, form.id, { EMAIL: quick }, 1_000)).body), refusedChallenge)
  assert.equal(await f.signup(form.id, quick), null)
  assert.deepEqual(result((await submitSolved(f, form.id, { EMAIL: address() }, 11 * 60_000)).body), refusedChallenge)
  assert.deepEqual(result((await f.submit(form, { EMAIL: address(), altcha: await f.altcha(other.id) })).body),
    refusedChallenge)
  const forged = JSON.parse(Buffer.from(await f.altcha(form.id), 'base64').toString('utf8')) as {
    challenge: { parameters: { cost: number } }
  }
  forged.challenge.parameters.cost = 0
  assert.deepEqual(result((await f.submit(form, {
    EMAIL: address(), altcha: Buffer.from(JSON.stringify(forged)).toString('base64'),
  })).body), refusedChallenge)
  assert.deepEqual(result((await f.submit(form, { EMAIL: address(), altcha: 'not a payload' })).body), refusedChallenge)

  // Possible, but quicker than most people: kept, and flagged for a look.
  const fast = address()
  assert.equal(result((await submitSolved(f, form.id, { EMAIL: fast }, 4_000)).body).result, 'success')
  assert.deepEqual((await f.signup(form.id, fast))?.flags, ['fast'])
})

dbTest('a post without a solved challenge is the plain path: allowed, under a tighter limit', async (t) => {
  const f = await signupWorld(t, { rules: {
    newsletterSubscribeIp: { max: 2, windowMs: 60_000 }, newsletterSubscribePlainIp: { max: 1, windowMs: 60_000 },
  } })
  const form = await f.openForm()
  const ip = f.place()
  assert.equal(result((await f.submit(form, { EMAIL: address() }, { ip })).body).result, 'success')
  assert.equal(result((await f.submit(form, { EMAIL: address() }, { ip })).body).msg, words.errors.tooMany)
  // A solved challenge is counted apart, and lifts no limit of its own.
  assert.equal(result((await submitSolved(f, form.id, { EMAIL: address() }, undefined, { ip })).body).result, 'success')
  assert.equal(result((await submitSolved(f, form.id, { EMAIL: address() }, undefined, { ip })).body).result, 'success')
  assert.equal(result((await submitSolved(f, form.id, { EMAIL: address() }, undefined, { ip })).body).msg,
    words.errors.tooMany)
})

dbTest('one address gets at most five confirmation emails a day', async (t) => {
  const f = await signupWorld(t, { rules: { newsletterSignupAddressDay: { max: 2, windowMs: 86_400_000 } } })
  const forms = [await f.openForm(), await f.openForm(), await f.openForm()]
  const email = address()
  assert.equal(result((await f.submit(forms[0]!, { EMAIL: email })).body).result, 'success')
  await f.forgetAddress(email)
  assert.equal(result((await f.submit(forms[1]!, { EMAIL: email })).body).result, 'success')
  await f.forgetAddress(email)
  assert.equal(result((await f.submit(forms[2]!, { EMAIL: email })).body).msg, words.errors.tooMany)
  assert.equal(await f.signup(forms[2]!.id, email), null)
})

dbTest('a throwaway address and one that keeps coming back are kept, and flagged', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm()
  const other = await f.openForm()
  const throwaway = `jana-${Date.now()}@mailinator.com`
  const under = `jana-${Date.now()}@eu.mailinator.com`
  assert.equal(result((await f.submit(form, { EMAIL: throwaway })).body).result, 'success')
  assert.deepEqual((await f.signup(form.id, throwaway))?.flags, ['disposable'])
  assert.equal(result((await f.submit(form, { EMAIL: under })).body).result, 'success')
  assert.deepEqual((await f.signup(form.id, under))?.flags, ['disposable'])

  const email = address()
  await f.submit(form, { EMAIL: email })
  await f.forgetAddress(email)
  await f.submit(other, { EMAIL: email })
  assert.deepEqual((await f.signup(other.id, email))?.flags, ['repeated'])
  const page = NewsletterSignupPageSchema.parse((await f.get(`${ROOT}/forms/${other.id}/signups`)).json().data)
  assert.deepEqual(page.rows[0]?.flags, ['repeated'])
})

dbTest('the team’s managed challenge keys: the secret is sealed and never answered back', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm()
  const early = await f.send('PATCH', `${ROOT}/forms/${form.id}`, { challenge: true })
  assert.equal(early.statusCode, 409)
  assert.equal(early.json().error.code, 'NEWSLETTER_CHALLENGE_NOT_CONFIGURED')

  const secret = 'turnstile-secret-0x4AAAAAAA'
  const saved = await f.send('PUT', `${ROOT}/settings`, {
    challenge: { provider: 'turnstile', secret, siteKey: '0x4AAAAAAAsite' },
  })
  assert.equal(saved.statusCode, 200, saved.body)
  assert.equal(saved.body.includes(secret), false)
  const settings = NewsletterSettingsSchema.parse(saved.json().data)
  assert.deepEqual(settings.challenge, { provider: 'turnstile', secretSet: true, siteKey: '0x4AAAAAAAsite' })
  const teamRow = await f.prisma.team.findUniqueOrThrow({ where: { id: f.seed.teamA }, select: { newsletterSettings: true } })
  const row = (teamRow.newsletterSettings ?? {}) as { challengeSecretRef?: string | null }
  assert.match(String(row.challengeSecretRef), /^secret_mcp_/)
  assert.equal(JSON.stringify(row).includes(secret), false)
  assert.equal((await f.get(`${ROOT}/settings`)).body.includes(secret), false)

  // A new site key alone keeps the secret; another provider without its own secret is refused and keeps it.
  const kept = NewsletterSettingsSchema.parse((await f.send('PUT', `${ROOT}/settings`, {
    challenge: { provider: 'turnstile', siteKey: '0x4AAAAAAAother' },
  })).json().data)
  assert.equal(kept.challenge?.secretSet, true)
  const moved = await f.send('PUT', `${ROOT}/settings`, {
    challenge: { provider: 'hcaptcha', siteKey: '10000000-ffff-ffff-ffff-000000000001' },
  })
  assert.equal(moved.statusCode, 409, moved.body)
  assert.equal(moved.json().error.code, 'NEWSLETTER_CHALLENGE_NOT_CONFIGURED')
  assert.deepEqual(NewsletterSettingsSchema.parse((await f.get(`${ROOT}/settings`)).json().data).challenge,
    { provider: 'turnstile', secretSet: true, siteKey: '0x4AAAAAAAother' })
  assert.equal(await f.prisma.mcpOAuthSecret.count({ where: { ref: String(row.challengeSecretRef) } }), 1)

  // With its own secret, another provider replaces the held one, which is erased.
  await f.send('PUT', `${ROOT}/settings`, {
    challenge: { provider: 'hcaptcha', secret: 'hcaptcha-secret', siteKey: '10000000-ffff-ffff-ffff-000000000001' },
  })
  assert.equal(await f.prisma.mcpOAuthSecret.count({ where: { ref: String(row.challengeSecretRef) } }), 0)
  const on = await f.send('PATCH', `${ROOT}/forms/${form.id}`, { challenge: true })
  assert.equal(on.statusCode, 200)
  const seen = NewsletterSignupFormPublicSchema.parse(
    (await f.get(NEWSLETTER_SIGNUP_PUBLIC_PATHS.form(form.id))).json().data,
  )
  assert.deepEqual(seen.challenge, { provider: 'hcaptcha', siteKey: '10000000-ffff-ffff-ffff-000000000001' })

  // Removing the provider takes the challenge off the team's forms.
  assert.equal(NewsletterSettingsSchema.parse((await f.send('PUT', `${ROOT}/settings`, { challenge: null })).json().data)
    .challenge, null)
  assert.equal((await f.prisma.newsletterSignupForm.findUniqueOrThrow({ where: { id: form.id } })).challenge, false)
})

dbTest('a form asking for Turnstile takes only a verified token for its own site', async (t) => {
  const f = await signupWorld(t)
  await f.send('PUT', `${ROOT}/settings`, {
    challenge: { provider: 'turnstile', secret: 'turnstile-secret', siteKey: '0x4AAAAAAAsite' },
  })
  const form = await f.openForm(undefined, { challenge: true })
  const host = new URL(SITE).host
  assert.deepEqual(result((await f.submit(form, { EMAIL: address() })).body), refusedChallenge)
  assert.deepEqual(result((await submitSolved(f, form.id, { EMAIL: address() })).body), refusedChallenge)
  assert.equal(f.siteverify.asked.length, 0, 'no token, nothing to ask')

  f.siteverify.answer = { hostname: host, success: true }
  const email = address()
  const passed = await submitSolved(f, form.id, { EMAIL: email, 'cf-turnstile-response': 'token-1' }, undefined,
    { ip: '203.0.113.7' })
  assert.equal(result(passed.body).result, 'success')
  const [asked] = f.siteverify.asked
  assert.equal(asked?.url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify')
  assert.equal(asked?.body.get('secret'), 'turnstile-secret')
  assert.equal(asked?.body.get('response'), 'token-1')
  assert.equal(asked?.body.get('remoteip'), '203.0.113.7')
  assert.ok(asked?.body.get('idempotency_key'))

  f.siteverify.answer = { hostname: 'elsewhere.test', success: true }
  assert.deepEqual(result((await submitSolved(f, form.id, { EMAIL: address(), 'cf-turnstile-response': 't' })).body),
    refusedChallenge)
  f.siteverify.answer = { success: false }
  assert.deepEqual(result((await submitSolved(f, form.id, { EMAIL: address(), 'cf-turnstile-response': 't' })).body),
    refusedChallenge)
  f.siteverify.answer = 'down'
  assert.deepEqual(result((await submitSolved(f, form.id, { EMAIL: address(), 'cf-turnstile-response': 't' })).body),
    refusedChallenge)
})

dbTest('hCaptcha is asked with the site key and no idempotency key', async (t) => {
  const f = await signupWorld(t)
  await f.send('PUT', `${ROOT}/settings`, {
    challenge: { provider: 'hcaptcha', secret: 'hcaptcha-secret', siteKey: 'hc-site' },
  })
  const form = await f.openForm(undefined, { challenge: true })
  f.siteverify.answer = { success: true }
  const passed = await submitSolved(f, form.id, { EMAIL: address(), 'h-captcha-response': 'hc-token' })
  assert.equal(result(passed.body).result, 'success')
  const [asked] = f.siteverify.asked
  assert.equal(asked?.url, 'https://api.hcaptcha.com/siteverify')
  assert.equal(asked?.body.get('sitekey'), 'hc-site')
  assert.equal(asked?.body.get('idempotency_key'), null)
})
