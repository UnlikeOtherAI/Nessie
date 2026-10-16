import assert from 'node:assert/strict'
import test from 'node:test'

import { Prisma } from '@prisma/client'
import {
  NEWSLETTER_CONSENT_WRITE_TOPIC,
  NEWSLETTER_PUBLIC_PATHS,
  NewsletterAudienceSchema,
  NewsletterCampaignSchema,
  NewsletterConsentWriteJobSchema,
  NewsletterRecordStandingSchema,
} from '@nessie/schemas'

import { newsletterWorld, sentCampaign } from './newsletter-fixture.js'
import { ROOT, signupWorld } from './newsletter-signup-fixture.js'

/**
 * Marketing consent is the CRM's (docs/standards/newsletter.md → "Consent"):
 * the person's own acts queue it for the worker, a colleague reads and sets it
 * on the record page as themselves, and the audience leaves out whoever
 * declined.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('leaving every newsletter declines marketing; leaving one list does not; coming back confirms', async (t) => {
  const f = await newsletterWorld(t)
  t.after(async () => {
    await f.prisma.$executeRaw(Prisma.sql`
      DELETE FROM queue_jobs WHERE topic = ${NEWSLETTER_CONSENT_WRITE_TOPIC} AND payload->>'teamId' = ${f.seed.teamA}
    `)
  })
  const campaign = await sentCampaign(f)
  const jobs = async (email: string) => (await f.prisma.queueJob.findMany({
    where: { topic: NEWSLETTER_CONSENT_WRITE_TOPIC, payload: { path: ['email'], equals: email } },
    orderBy: { enqueuedAt: 'asc' },
  })).map((job) => NewsletterConsentWriteJobSchema.parse(job.payload))
  const leave = (recipientId: string, payload: unknown) => f.app.inject({
    method: 'POST', url: NEWSLETTER_PUBLIC_PATHS.unsubscribeApi(f.token(recipientId)), payload: payload as object,
  })

  const list = campaign.recipient('r1')
  assert.equal((await leave(list.id, { reason: null, scope: 'list' })).statusCode, 200)
  assert.deepEqual(await jobs(list.email), [])

  const all = campaign.recipient('r2')
  assert.equal((await leave(all.id, { reason: 'tooMany', scope: 'all' })).statusCode, 200)
  const [declined] = await jobs(all.email)
  assert.deepEqual({ ...declined, at: 'at' }, {
    at: 'at', email: all.email, source: 'unsubscribe', state: 'declined', teamId: f.seed.teamA,
  })

  const back = await f.app.inject({ method: 'POST', url: `${NEWSLETTER_PUBLIC_PATHS.unsubscribeApi(f.token(all.id))}/resubscribe` })
  assert.equal(back.statusCode, 200)
  assert.deepEqual((await jobs(all.email)).map((job) => `${job.state}:${job.source}`),
    ['declined:unsubscribe', 'confirmed:resubscribe'])
})

dbTest('a record page reads consent from the CRM as the person, and says nothing when it cannot', async (t) => {
  const f = await signupWorld(t)
  f.person('crm-jana', 'Jana Nováková', ['jana@example.test'])
  const standing = async () => {
    const response = await f.get(`${ROOT}/records/crm-jana`)
    assert.equal(response.statusCode, 200, response.body)
    return NewsletterRecordStandingSchema.parse(response.json().data)
  }
  // Nobody ever set it: the CRM's default.
  assert.deepEqual((await standing()).consent, { at: null, source: null, state: 'not_confirmed' })
  f.consent.set('crm-jana', { at: '2026-10-16T10:00:00.000Z', source: 'unsubscribe', state: 'declined' })
  assert.deepEqual((await standing()).consent, { at: '2026-10-16T10:00:00.000Z', source: 'unsubscribe', state: 'declined' })
  f.crm.hidden.add('crm-jana')
  assert.equal((await standing()).consent, null)
  f.crm.hidden.delete('crm-jana')
  f.world.crmDown = true
  assert.equal((await standing()).consent, null)
})

dbTest('a colleague records consent as themselves; confirming needs where it came from', async (t) => {
  const f = await signupWorld(t)
  f.person('crm-jana', 'Jana Nováková', ['Jana@Example.test'])
  f.person('crm-nomail', 'No Mail', [])
  const set = (recordId: string, payload: unknown) => f.send('PUT', `${ROOT}/records/${recordId}/consent`, payload)

  const unexplained = await set('crm-jana', { state: 'confirmed' })
  assert.equal(unexplained.statusCode, 400)
  assert.equal(unexplained.json().error.code, 'VALIDATION_ERROR')
  assert.deepEqual(f.consentWrites, [])

  const recorded = await set('crm-jana', { reason: 'Signed the paper form at the fair', state: 'confirmed' })
  assert.equal(recorded.statusCode, 200, recorded.body)
  assert.equal(NewsletterRecordStandingSchema.parse(recorded.json().data).consent?.state, 'confirmed')
  assert.deepEqual(f.consentWrites, [{
    email: 'jana@example.test', reason: 'Signed the paper form at the fair', recordId: 'crm-jana', state: 'confirmed',
  }])
  const [audit] = await f.prisma.auditLog.findMany({
    where: { action: 'comms.newsletter.consent_updated', resourceId: 'crm-jana' },
  })
  assert.equal((audit?.metadata as { state?: string }).state, 'confirmed')
  assert.equal(JSON.stringify(audit?.metadata).includes('fair'), false, 'the reason is the CRM’s, never the audit’s')

  assert.equal((await set('crm-jana', { state: 'declined' })).statusCode, 200)
  const nowhere = await set('crm-nomail', { state: 'declined' })
  assert.equal(nowhere.statusCode, 400)
  const missing = await set('crm-nobody', { state: 'declined' })
  assert.equal(missing.statusCode, 404)
  const bare = await f.app.inject({ method: 'PUT', url: `${ROOT}/records/crm-jana/consent`, payload: { state: 'declined' } })
  assert.equal(bare.statusCode, 403)
})

dbTest('the audience leaves out whoever declined, and says how many', async (t) => {
  const f = await signupWorld(t)
  for (const id of ['r1', 'r2', 'r3']) f.person(id, `Person ${id}`)
  f.consent.set('r2', { at: '2026-10-16T10:00:00.000Z', source: 'unsubscribe', state: 'declined' })
  f.consent.set('r3', { at: null, source: null, state: 'not_confirmed' })
  const list = await f.list()
  await f.prisma.commsContactListMember.createMany({ data: ['r1', 'r2', 'r3'].map((providerRecordId, index) => ({
    addedAt: new Date(Date.now() - 60_000 + index * 1000), authorityId: f.authority.id, listId: list.id,
    providerRecordId,
  })) })
  const created = await f.send('POST', `${ROOT}/campaigns`, { listId: list.id, name: 'October', start: { kind: 'blank' } })
  const campaign = NewsletterCampaignSchema.parse(created.json().data)
  let audience = NewsletterAudienceSchema.parse((await f.send('POST', `${ROOT}/campaigns/${campaign.id}/audience`, {}))
    .json().data)
  for (let turn = 0; audience.state !== 'ready' && turn < 20; turn += 1) {
    audience = NewsletterAudienceSchema.parse((await f.send('POST', `${ROOT}/campaigns/${campaign.id}/audience`, {}))
      .json().data)
  }
  assert.equal(audience.state, 'ready')
  assert.equal(audience.recipients, 2)
  assert.equal(audience.skipped.declined, 1)
  const recipients = await f.prisma.newsletterRecipient.findMany({ where: { campaignId: campaign.id } })
  assert.deepEqual(recipients.map((row) => row.providerRecordId).sort(), ['r1', 'r3'])
  await f.prisma.newsletterCampaign.delete({ where: { id: campaign.id } })
})
