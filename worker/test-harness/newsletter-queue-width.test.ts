import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

import { Pool } from 'pg'
import { AT_REST_SECRET_PURPOSE, createPgListener, PgQueueProvider, sealSecret } from '@nessie/runtime'
import {
  NEWSLETTER_SIGNUP_CONFIRMATION_TOPIC as topic, NEWSLETTER_SIGNUP_WORDS, NewsletterSignupConfirmationJobSchema,
} from '@nessie/schemas'
import { verifyNewsletterSignupToken } from '@nessie/team-admin'
import { AUTH_SECRET, FIELDS, SITE, signupWorld, type SignupWorld } from '../../api/test/newsletter-signup-fixture.js'
import { runPermissionBatch } from '../../scripts/agent-permissions/run-permission-batch.mjs'
import { sendNewsletterSignupConfirmation, type SignupConfirmationDeliver } from '../src/control/newsletter/signup-confirmation.js'
import { NEWSLETTER_ENCRYPTION, NEWSLETTER_ORIGINS } from '../test/db/newsletter-fixture.js'

const caseCount = 60
const title = (index: number) => 'Monthly roast notes ' + index
const emailFor = (index: number) => 'reader-' + index + '@example.test'

test('concurrent public signups each receive their own confirmation', { timeout: 150_000 }, async t => {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  const url = new URL(process.env.DATABASE_URL ?? '')
  assert.equal(url.hostname, '127.0.0.1')
  assert.match(url.pathname, /^\/queue_width_[a-z0-9_]+$/)
  const width = Number(process.env.CASE_WORKERS)
  assert.ok([3, 6].includes(width))
  const f = await signupWorld(t)
  assert.equal(await f.prisma.queueJob.count({ where: { topic } }), 0)

  let httpActive = 0
  let httpPeak = 0
  f.app.addHook('onRequest', async request => {
    if (request.url.startsWith('/api/newsletter/subscribe/')) httpPeak = Math.max(httpPeak, ++httpActive)
  })
  f.app.addHook('onResponse', async request => {
    if (request.url.startsWith('/api/newsletter/subscribe/')) httpActive--
  })

  const mailbox = await f.mailbox()
  await f.prisma.mailboxConnectionCredential.create({ data: {
    connectionId: mailbox.id, keyVersion: 'ci-test',
    secretCiphertext: sealSecret(NEWSLETTER_ENCRYPTION, 'synthetic-fixture-password', AT_REST_SECRET_PURPOSE.mailboxCredential),
  } })
  const postalAddress = '1 Roast Street\nBrno'
  await f.prisma.newsletterSettings.upsert({ where: { teamId: f.seed.teamA }, update: { postalAddress },
    create: { organizationId: f.seed.organizationId, teamId: f.seed.teamA, postalAddress } })
  const forms: Awaited<ReturnType<SignupWorld['form']>>[] = []
  for (let index = 0; index < 6; index++) {
    forms.push(await f.form({ fields: FIELDS, title: title(index), senderConnectionId: mailbox.id }))
  }
  const base = await f.app.listen({ host: '127.0.0.1', port: 0 })
  const pool = new Pool({ connectionString: url.href, max: 12 })
  const listener = createPgListener(url.href)
  const provider = new PgQueueProvider(pool, { listener })
  const mails = new Map<string, Parameters<SignupConfirmationDeliver>[1]>()
  const deliver: SignupConfirmationDeliver = async (_sender, message) => {
    assert.equal(message.to.length, 1)
    const address = message.to[0]!
    assert.ok(!mails.has(address), 'duplicate confirmation')
    mails.set(address, message)
  }
  const deps = { prisma: f.prisma, encryptionSecret: NEWSLETTER_ENCRYPTION, origins: () => NEWSLETTER_ORIGINS,
    secret: AUTH_SECRET, deliver }
  const spans: { start: number; end: number }[] = []
  const jobRuns = new Map<string, { attempt: number; enqueuedAt: string }>()
  const completions = new Map<string, ReturnType<typeof Promise.withResolvers<string | undefined>>>()
  const completion = (signupId: string) => {
    let result = completions.get(signupId)
    if (!result) {
      result = Promise.withResolvers<string | undefined>()
      completions.set(signupId, result)
    }
    return result
  }
  let active = 0
  let peak = 0
  const subscription = provider.subscribe(topic, async job => {
    const payload = NewsletterSignupConfirmationJobSchema.parse(job.payload)
    const start = performance.now()
    peak = Math.max(peak, ++active)
    try {
      jobRuns.set(payload.signupId, { attempt: job.attempt, enqueuedAt: job.enqueuedAt })
      await sendNewsletterSignupConfirmation(deps, payload, job)
      completion(payload.signupId).resolve(undefined)
    } catch (error) {
      completion(payload.signupId).resolve(String(error))
      throw error
    } finally {
      active--
      spans.push({ start, end: performance.now() })
    }
  }, { concurrency: width })

  const submit = async (index: number) => {
    const form = forms[index % forms.length]!
    const email = emailFor(index)
    const fields = { EMAIL: email, FNAME: 'Reader ' + index, LNAME: 'Nováková', TOPIC: 'opt-coffee' }
    const response = await fetch(base + '/api/newsletter/subscribe/post-json?f=' + form.id, {
      method: 'POST', headers: { origin: SITE, 'content-type': 'application/json' }, body: JSON.stringify(fields),
    })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('access-control-allow-origin'), '*')
    assert.deepEqual(await response.json(), { field: null, msg: NEWSLETTER_SIGNUP_WORDS['en-GB'].almostFinished, result: 'success' })
    const row = await f.signup(form.id, email)
    assert.ok(row)
    assert.deepEqual(row.values, fields)
    assert.equal(row.state, 'pending')
    assert.equal(row.source, 'embed')
    assert.equal(row.pageOrigin, new URL(SITE).host)
    assert.equal(row.confirmationCount, 1)
    const result = completion(row.id)
    const deadline = setTimeout(() => result.resolve('worker timed out'), 30_000)
    try {
      assert.equal(await result.promise, undefined)
    } finally {
      clearTimeout(deadline)
    }
    return row.id
  }
  const waitForAcks = async (count: number) => {
    const deadline = performance.now() + 30_000
    while (await f.prisma.queueJob.count({ where: { topic, status: 'done' } }) < count) {
      assert.ok(performance.now() < deadline, 'timed out waiting for queue acknowledgements')
      await sleep(10)
    }
  }
  try {
    await submit(caseCount)
    await waitForAcks(1)
    spans.length = 0
    peak = 0
    httpPeak = 0
    const startCpu = process.cpuUsage()
    const start = performance.now()
    const cases = Array.from({ length: caseCount }, (_, index) => ({ key: emailFor(index), index }))
    const batch = await runPermissionBatch(cases, { concurrency: caseCount,
      execute: (item: typeof cases[number]) => submit(item.index) })
    assert.equal(batch.failed, 0, JSON.stringify(batch.cases.filter((row: { status: string }) => row.status === 'failed').slice(0, 2)))
    await waitForAcks(caseCount + 1)
    const elapsedMs = performance.now() - start
    const cpu = process.cpuUsage(startCpu)
    assert.equal(batch.peakInFlight, caseCount)
    assert.equal(spans.length, caseCount)
    assert.equal(mails.size, caseCount + 1)
    const jobs = await f.prisma.queueJob.findMany({ where: { topic } })
    assert.equal(jobs.length, caseCount + 1)
    assert.ok(jobs.every(job => job.status === 'done' && job.attempt === 1 && !job.lockedUntil && !job.errorMessage))
    for (const { index } of cases) {
      const email = emailFor(index)
      const form = forms[index % forms.length]!
      const row = await f.signup(form.id, email)
      assert.ok(row?.confirmationSentAt)
      assert.equal(row.claimedAt, null)
      assert.equal(row.state, 'pending')
      const key = 'newsletter-signup-confirm:' + row.id + ':1'
      assert.deepEqual(jobs.find(job => job.idempotencyKey === key)?.payload, { count: 1, signupId: row.id })
      const consent = await f.consentJobs(email)
      assert.equal(consent.length, 1)
      assert.deepEqual({ ...(consent[0]!.payload as object), at: undefined }, { at: undefined, email, formId: form.id,
        signupId: row.id, source: 'signup_form', state: 'not_confirmed', teamId: f.seed.teamA })
      const mail = mails.get(email)
      assert.ok(mail)
      assert.deepEqual(mail.to, [email])
      assert.equal(mail.messageId, 'signup-' + row.id + '.1@acme.test')
      assert.equal(mail.fromName, form.title)
      assert.equal(mail.subject, 'Please confirm your subscription to ' + form.title)
      assert.equal(mail.listUnsubscribe, undefined)
      assert.ok(!/<img\b/i.test(mail.html ?? ''))
      assert.ok(mail.text.includes(postalAddress) && mail.text.includes(form.title))
      const link = /<a\s[^>]*href="([^"]+)"/.exec(mail.html ?? '')?.[1]
      const prefix = NEWSLETTER_ORIGINS.api + '/api/newsletter/subscribe/confirm/'
      assert.ok(link && link.startsWith(prefix) && mail.text.includes(link))
      assert.equal(verifyNewsletterSignupToken(link.slice(prefix.length), AUTH_SECRET), row.id)
      await sendNewsletterSignupConfirmation(deps, { count: 1, signupId: row.id }, jobRuns.get(row.id)!)
    }
    const workerMs = Math.max(...spans.map(s => s.end)) - Math.min(...spans.map(s => s.start))
    const slotMs = spans.reduce((sum, s) => sum + s.end - s.start, 0)
    t.diagnostic(JSON.stringify({ workers: width, cases: caseCount, passed: batch.passed, failures: batch.failed,
      skips: 0, retries: 0, driverPeak: batch.peakInFlight, httpPeak, workerPeak: peak, driverMs: batch.elapsedMs,
      elapsedMs, workerMs, slotMs, casesPerSecond: caseCount * 1000 / elapsedMs, nodeCpuMs: (cpu.user + cpu.system) / 1000 }))
  } finally {
    subscription.stop()
    await subscription.done
    await listener.close()
    await pool.end()
  }
})
