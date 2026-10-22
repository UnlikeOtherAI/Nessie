import assert from 'node:assert/strict'
import test from 'node:test'
import { NEWSLETTER_SEND_TOPIC, NewsletterCampaignReportSchema, NewsletterCampaignSchema } from '@nessie/schemas'
import { newsletterWorld, ROOT } from './newsletter-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a resend goes to the people the original missed: who did not open it, who joined since, or both', async (t) => {
  const f = await newsletterWorld(t)
  for (const id of ['r1', 'r2', 'r3', 'r4', 'r5']) f.person(id, `Person ${id}`)
  f.person('r9', 'Hidden then'); f.crm.hidden.add('r9')
  const list = await f.list('Regulars', ['r1', 'r2', 'r3', 'r4', 'r5', 'r9'])
  const sender = await f.mailbox('News')
  const original = await f.draft({ listId: list.id, senderId: sender.id })
  const resend = `${ROOT}/campaigns/${original.id}/resend`
  const early = await f.send('POST', resend, { newPeople: true, subject: 'Again', unopened: true })
  assert.equal(early.statusCode, 409); assert.equal(early.json().error.code, 'NEWSLETTER_NOT_SENT')
  assert.equal((await f.audience(original.id)).at(-1)?.recipients, 5)
  await f.send('POST', `${ROOT}/campaigns/${original.id}/send`, { language: 'en-GB' })
  await f.markSent(original.id, new Date(Date.now() - 3_600_000))

  // What came back: one opened it, one left, one bounced, two never opened it — one of whom has left since.
  const row = (address: string, data: object) => f.prisma.newsletterRecipient.updateMany({
    where: { campaignId: original.id, email: address }, data,
  })
  await row('r1@example.test', { firstOpenedAt: new Date(), lastOpenedAt: new Date(), openCount: 1 })
  await row('r2@example.test', { unsubscribedAt: new Date(), unsubscribeScope: 'list' })
  await row('r3@example.test', { state: 'bounced', bounce: 'hard' })
  await f.prisma.newsletterSuppression.create({ data: {
    organizationId: f.seed.organizationId, teamId: f.seed.teamA, email: 'r5@example.test', kind: 'unsubscribed', scopeKey: 'all',
  } })
  // Who joined since: a new person, one with no address, and a second record of somebody who did not open it.
  f.crm.hidden.delete('r9')
  f.person('r6', 'New Person'); f.person('r7', 'New, no address', []); f.person('r8', 'r4 again', ['r4@example.test'])
  await f.join(list.id, ['r6', 'r7', 'r8'], f.authority.id, new Date())

  const report = NewsletterCampaignReportSchema.parse((await f.get(`${ROOT}/campaigns/${original.id}/report`)).json().data)
  // Counted from the rows, without the CRM: r4 and r5 did not open it; r6, r7 and r8 joined since.
  assert.deepEqual(report.resendAudience, { newPeople: 3, unopened: 2 })

  const make = async (choice: { newPeople: boolean; unopened: boolean }) => {
    const response = await f.send('POST', resend, { ...choice, subject: 'In case you missed it' })
    assert.equal(response.statusCode, 201, response.body)
    return NewsletterCampaignSchema.parse(response.json().data)
  }
  const both = await make({ newPeople: true, unopened: true })
  assert.deepEqual(both.resend, { newPeople: true, of: original.id, unopened: true })
  assert.deepEqual([both.status, both.name, both.subject, both.listId, both.sender?.connectionId, both.fromName],
    ['draft', original.name, 'In case you missed it', list.id, sender.id, 'Acme Coffee'])
  assert.deepEqual(both.content, original.content)
  // A resend goes to its original's list.
  const moved = await f.send('PATCH', `${ROOT}/campaigns/${both.id}`, { listId: (await f.list('Other', [])).id })
  assert.equal(moved.statusCode, 400); assert.equal(moved.json().error.code, 'VALIDATION_ERROR')

  // The unopened are copied from the original's rows, a step at a time; only who joined since is read from the CRM.
  Object.assign(f.world.limits, { budgetMs: 0, copy: 1, read: 2 })
  f.crm.calls.length = 0
  const answers = await f.audience(both.id)
  assert.deepEqual(answers.map((answer) => [answer.state, answer.looked]), [
    ['resolving', 1], ['resolving', 2], ['resolving', 4], ['resolving', 5], ['ready', 5],
  ])
  // After both of the unopened were looked at, one is on the send and one was skipped.
  assert.deepEqual(answers.slice(1).map((answer) => answer.recipients), [1, 2, 2, 2])
  assert.deepEqual(answers.at(-1), {
    looked: 5, recipients: 2, state: 'ready', total: 5,
    skipped: { bounced: 0, declined: 0, duplicate: 1, noEmail: 1, notConfirmed: 0, unreadable: 0, unsubscribed: 1 },
  })
  const recipients = async (campaignId: string) => (await f.prisma.newsletterRecipient.findMany({
    where: { campaignId }, orderBy: { email: 'asc' },
  })).map((entry) => [entry.email, entry.providerRecordId, entry.state])
  assert.deepEqual(await recipients(both.id), [['r4@example.test', 'r4', 'pending'], ['r6@example.test', 'r6', 'pending']])
  assert.deepEqual(f.crm.calls.filter((call) => call.method === 'get').map((call) => call.args).sort(), ['r6', 'r7', 'r8'])

  Object.assign(f.world.limits, { budgetMs: 5_000, copy: 500, read: 24 })
  f.crm.calls.length = 0
  const unopened = await make({ newPeople: false, unopened: true })
  assert.deepEqual((await f.audience(unopened.id)).at(-1), {
    looked: 2, recipients: 1, state: 'ready', total: 2,
    skipped: { bounced: 0, declined: 0, duplicate: 0, noEmail: 0, notConfirmed: 0, unreadable: 0, unsubscribed: 1 },
  })
  assert.deepEqual(await recipients(unopened.id), [['r4@example.test', 'r4', 'pending']])
  assert.equal(f.crm.calls.length, 0)

  // Somebody on the list before the send who was not sent it did not join since: r9 is not "new".
  const joined = await make({ newPeople: true, unopened: false })
  assert.deepEqual((await f.audience(joined.id)).at(-1), {
    looked: 3, recipients: 2, state: 'ready', total: 3,
    skipped: { bounced: 0, declined: 0, duplicate: 0, noEmail: 1, notConfirmed: 0, unreadable: 0, unsubscribed: 0 },
  })
  assert.deepEqual(await recipients(joined.id), [['r4@example.test', 'r8', 'pending'], ['r6@example.test', 'r6', 'pending']])

  // It is a campaign like any other from here: sent by a person, with its own context and job.
  const sent = await f.send('POST', `${ROOT}/campaigns/${both.id}/send`, { language: 'en-GB' })
  assert.equal(sent.statusCode, 200, sent.body); assert.equal(sent.json().data.counts.recipients, 2)
  assert.equal((await f.jobs(both.id, NEWSLETTER_SEND_TOPIC)).length, 1)
  // The original is untouched by any of it.
  assert.equal(await f.prisma.newsletterRecipient.count({ where: { campaignId: original.id } }), 5)
})
