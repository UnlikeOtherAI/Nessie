import assert from 'node:assert/strict'
import test from 'node:test'

import { NEWSLETTER_SIGNUP_PUBLIC_PATHS, NewsletterSignupFormSchema, NewsletterSignupFormsResponseSchema } from '@nessie/schemas'

import { ADMIN, address, ROOT, SITE, signupWorld, type SignupWorld } from './newsletter-signup-fixture.js'

/**
 * Where a signup form is live, and the list it fills
 * (docs/standards/newsletter.md → "Signup forms" → "Where a form is live"):
 * the snippet's page loads and posts name the site, never Nessie's own pages,
 * at most once an hour per site, twenty sites newest first; a new form with no
 * list gets one of its own.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const read = async (f: SignupWorld, formId: string) =>
  NewsletterSignupFormSchema.parse((await f.get(`${ROOT}/forms/${formId}`)).json().data)
const load = (f: SignupWorld, formId: string, headers: Record<string, string>, ip = f.place()) =>
  f.app.inject({ method: 'GET', url: NEWSLETTER_SIGNUP_PUBLIC_PATHS.challenge(formId), headers, remoteAddress: ip })

dbTest('a page that loads the snippet, or posts to it, says where the form is live', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm()
  assert.equal(form.installation, null)
  assert.equal((await load(f, form.id, {})).statusCode, 200)
  assert.equal((await load(f, form.id, { origin: ADMIN })).statusCode, 200)
  assert.equal((await load(f, form.id, { origin: 'null' })).statusCode, 200)
  assert.equal((await read(f, form.id)).installation, null, 'Nessie’s own pages and pages with no origin do not count')

  await load(f, form.id, { origin: SITE })
  const first = (await read(f, form.id)).installation
  assert.deepEqual(first?.origins, [SITE])
  assert.equal(first?.firstSeenAt, first?.lastSeenAt)

  // A post from a page that sends only its Referer.
  await f.app.inject({
    method: 'POST', url: NEWSLETTER_SIGNUP_PUBLIC_PATHS.postJson(form.id), remoteAddress: f.place(),
    headers: { referer: 'https://blog.acme-coffee.test/2026/10/beans?utm=x' }, payload: { EMAIL: address() },
  })
  const second = (await read(f, form.id)).installation
  // In the order first seen: the first is the site the channel is named after.
  assert.deepEqual(second?.origins, [SITE, 'https://blog.acme-coffee.test'])
  assert.equal(second?.firstSeenAt, first?.firstSeenAt)
  const listed = NewsletterSignupFormsResponseSchema.parse((await f.get(`${ROOT}/forms`)).json().data)
  assert.deepEqual(listed.forms.find((row) => row.id === form.id)?.installation?.origins, second?.origins)
})

dbTest('a busy page is written down once an hour; twenty sites are kept, in the order first seen', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm()
  await load(f, form.id, { origin: SITE })
  const seen = (await f.prisma.newsletterSignupForm.findUniqueOrThrow({ where: { id: form.id } })).installedLastSeenAt
  await load(f, form.id, { origin: SITE })
  assert.deepEqual((await f.prisma.newsletterSignupForm.findUniqueOrThrow({ where: { id: form.id } }))
    .installedLastSeenAt, seen)
  const earlier = new Date(Date.now() - 2 * 3_600_000)
  await f.prisma.newsletterSignupForm.update({ where: { id: form.id }, data: { installedLastSeenAt: earlier } })
  await load(f, form.id, { origin: SITE })
  const later = (await f.prisma.newsletterSignupForm.findUniqueOrThrow({ where: { id: form.id } })).installedLastSeenAt
  assert.ok(later && later > earlier)

  for (let site = 0; site < 22; site += 1) await load(f, form.id, { origin: `https://site-${site}.test` })
  const { installation } = await read(f, form.id)
  // Whoever forges an Origin later adds nothing once twenty are held, and never renames the first.
  assert.equal(installation?.origins.length, 20)
  assert.equal(installation?.origins[0], SITE)
  assert.equal(installation?.origins.at(-1), 'https://site-18.test')
  assert.equal(installation?.origins.includes('https://site-19.test'), false)
  const before = (await f.prisma.newsletterSignupForm.findUniqueOrThrow({ where: { id: form.id } })).installedLastSeenAt
  await load(f, form.id, { origin: 'https://site-21.test' })
  assert.deepEqual((await f.prisma.newsletterSignupForm.findUniqueOrThrow({ where: { id: form.id } }))
    .installedLastSeenAt, before)
})

dbTest('the challenge route answers a place only so often', async (t) => {
  const f = await signupWorld(t, { rules: { newsletterChallengeIp: { max: 2, windowMs: 60_000 } } })
  const form = await f.openForm()
  const ip = f.place()
  assert.equal((await load(f, form.id, { origin: SITE }, ip)).statusCode, 200)
  assert.equal((await load(f, form.id, { origin: SITE }, ip)).statusCode, 200)
  const limited = await load(f, form.id, { origin: SITE }, ip)
  assert.equal(limited.statusCode, 429)
  assert.equal(limited.headers['access-control-allow-origin'], '*')
  assert.equal((await load(f, form.id, { origin: SITE })).statusCode, 200)
})

dbTest('a channel is the team’s choice, and installation is recorded either way', async (t) => {
  const f = await signupWorld(t)
  const form = await f.openForm()
  assert.equal(form.channel, false)
  await load(f, form.id, { origin: SITE })
  assert.deepEqual((await read(f, form.id)).installation?.origins, [SITE])
  const on = await f.send('PATCH', `${ROOT}/forms/${form.id}`, { channel: true })
  assert.equal(NewsletterSignupFormSchema.parse(on.json().data).channel, true)
  assert.deepEqual(NewsletterSignupFormSchema.parse(on.json().data).installation?.origins, [SITE])
})

dbTest('a new form with no list gets a list of its own, named after it', async (t) => {
  const f = await signupWorld(t)
  const name = `Footer ${Date.now()}`
  const form = await f.form({}, { listId: null, name })
  assert.ok(form.listId)
  const list = await f.prisma.commsContactList.findUniqueOrThrow({ where: { id: form.listId } })
  assert.equal(list.name, name)
  assert.equal(list.teamId, f.seed.teamA)
  const audit = await f.prisma.auditLog.count({ where: { action: 'comms.contact_list.created', resourceId: list.id } })
  assert.equal(audit, 1)

  const again = await f.form({}, { listId: null, name })
  assert.equal((await f.prisma.commsContactList.findUniqueOrThrow({ where: { id: again.listId! } })).name, `${name} (2)`)
  await f.prisma.commsContactList.create({ data: {
    name: `${name.toUpperCase()} (3)`, organizationId: f.seed.organizationId, teamId: f.seed.teamA,
  } })
  const third = await f.form({}, { listId: null, name })
  assert.equal((await f.prisma.commsContactList.findUniqueOrThrow({ where: { id: third.listId! } })).name, `${name} (4)`)
})
