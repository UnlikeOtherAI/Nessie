import assert from 'node:assert/strict'
import test from 'node:test'

import {
  emptyNewsletterSkipped,
} from '@nessie/schemas'

import { CustomerProviderError } from '@nessie/team-admin'
import { newsletterWorld, ROOT } from './newsletter-fixture.js'
import { readyNewsletter } from './newsletter-fixture.js'

/**
 * Newsletter audience resolution against real Postgres and a stub CRM:
 * progress is resumable, reflects the current list, and preserves the exact
 * reasons people were excluded from this team's audience.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the audience is read from the CRM a slice a request, and everyone left out is counted with the reason', async (t) => {
  const f = await newsletterWorld(t)
  f.person('r1', 'Jana Nováková'); f.person('r2', 'Marek Horák')
  f.person('r3', 'Hidden from the sender'); f.crm.hidden.add('r3')
  f.person('r4', 'Nobody Home', [])
  f.person('r5', 'Jana again', [' R1@Example.test '])
  f.person('r6', 'Left this list'); f.person('r7', 'Bounced before'); f.person('r8', 'Left everything')
  f.person('r9', 'Left another list')
  f.person('r10', '山田 太郎', ['not an address', 'R10@Example.test'])
  const list = await f.list('Regulars', ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9', 'r10', 'r11-gone-from-crm'])
  const otherList = await f.list('Wholesale', [])
  // A member added under a CRM the team has since left is nobody.
  const oldCrm = await f.prisma.commsCrmAuthority.findFirstOrThrow({ where: { teamId: f.seed.teamB } })
  await f.join(list.id, ['legacy-1'], oldCrm.id)
  const skip = (address: string, kind: 'bounced' | 'unsubscribed', scopeKey: string) =>
    f.prisma.newsletterSuppression.create({ data: {
      organizationId: f.seed.organizationId, teamId: f.seed.teamA, email: address, kind, scopeKey,
      listId: scopeKey === 'all' ? null : scopeKey,
    } })
  await skip('r6@example.test', 'unsubscribed', list.id)
  await skip('r7@example.test', 'bounced', 'all')
  await skip('r8@example.test', 'unsubscribed', 'all')
  await skip('r9@example.test', 'unsubscribed', otherList.id)
  const sender = await f.mailbox('News')
  const draft = await f.draft({ listId: list.id, senderId: sender.id })

  // Three members a request, one step each: the admin asks again until it is ready.
  Object.assign(f.world.limits, { budgetMs: 0, read: 3 })
  const answers = await f.audience(draft.id)
  assert.deepEqual(answers.map((answer) => [answer.state, answer.looked, answer.total]), [
    ['resolving', 3, 11], ['resolving', 6, 11], ['resolving', 9, 11], ['resolving', 11, 11], ['ready', 11, 11],
  ])
  assert.deepEqual(answers.map((answer) => answer.recipients), [2, 2, 3, 4, 4])
  const expected = { bounced: 1, duplicate: 1, noEmail: 1, unreadable: 2, unsubscribed: 2 }
  assert.deepEqual(answers.at(-1), { looked: 11, recipients: 4, skipped: expected, state: 'ready', total: 11 })

  const rows = await f.prisma.newsletterRecipient.findMany({ where: { campaignId: draft.id }, orderBy: { email: 'asc' } })
  assert.deepEqual(rows.map((row) => [row.email, row.name, row.providerRecordId, row.state]), [
    ['r10@example.test', '山田 太郎', 'r10', 'pending'],
    ['r1@example.test', 'Jana Nováková', 'r1', 'pending'],
    ['r2@example.test', 'Marek Horák', 'r2', 'pending'],
    ['r9@example.test', 'Left another list', 'r9', 'pending'],
  ])
  assert.ok(rows.every((row) => row.authorityId === f.authority.id && row.teamId === f.seed.teamA))
  const stored = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: draft.id } })
  assert.equal(stored.recipientCount, 4); assert.equal(stored.audienceState, 'ready')
  // Each member was read from the CRM as the caller, and nobody under the old CRM was asked for.
  const read = f.crm.calls.filter((call) => call.method === 'get').map((call) => call.args)
  assert.equal(read.includes('legacy-1'), false); assert.equal(new Set(read).size, 11)

  // Asked again it answers what is known; started over it reads the list again and counts nobody twice.
  assert.equal((await f.audience(draft.id)).length, 1)
  Object.assign(f.world.limits, { budgetMs: 5_000, read: 24 })
  assert.deepEqual(await f.audience(draft.id, true), [{ looked: 11, recipients: 4, skipped: expected, state: 'ready', total: 11 }])
  assert.equal(await f.prisma.newsletterRecipient.count({ where: { campaignId: draft.id } }), 4)

  // A colleague's audience is their own reading: asking as them starts it over as them.
  f.as(f.seed.responder.id)
  f.crm.hidden.delete('r3')
  const theirs = (await f.audience(draft.id)).at(-1)
  assert.deepEqual([theirs?.recipients, theirs?.skipped.unreadable], [5, 1])
  const progress = (await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: draft.id } })).audienceProgress
  assert.equal((progress as { byUserId: string }).byUserId, f.seed.responder.id)

  // No list, no audience; a team with no CRM has nobody on any list.
  const unaddressed = await f.create()
  const refused = await f.send('POST', `${ROOT}/campaigns/${unaddressed.id}/audience`, {})
  assert.equal(refused.statusCode, 409); assert.equal(refused.json().error.code, 'NEWSLETTER_NOT_READY')
  assert.deepEqual(refused.json().error.details, { missing: ['recipients'] })
  await f.prisma.commsCrmAuthority.delete({ where: { id: f.authority.id } })
  assert.deepEqual((await f.audience(draft.id)).at(-1),
    { looked: 0, recipients: 0, skipped: emptyNewsletterSkipped(), state: 'ready', total: 0 })
})

dbTest('a CRM that cannot be reached stops the reading where it was, and says so', async (t) => {
  const f = await newsletterWorld(t)
  const { list, sender } = await readyNewsletter(f)
  const draft = await f.draft({ listId: list.id, senderId: sender.id })
  const get = f.crm.provider.get
  f.crm.provider.get = async (recordId) => {
    if (recordId === 'r2') throw new CustomerProviderError('UNAVAILABLE', 'DeepCRM is down')
    return get(recordId)
  }
  Object.assign(f.world.limits, { budgetMs: 0, read: 1 })
  const audience = `${ROOT}/campaigns/${draft.id}/audience`
  assert.deepEqual((await f.send('POST', audience, {})).json().data.looked, 1)
  const down = await f.send('POST', audience, {})
  assert.equal(down.statusCode, 503); assert.equal(down.json().error.code, 'CRM_UNAVAILABLE')
  // Nobody was counted as unreadable, and what was read stays read.
  const stored = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: draft.id } })
  assert.equal(stored.audienceState, 'resolving'); assert.equal(stored.recipientCount, 1)
  assert.deepEqual((stored.audienceProgress as { skipped: unknown }).skipped, emptyNewsletterSkipped())
  // It cannot be sent on half an audience.
  const send = await f.send('POST', `${ROOT}/campaigns/${draft.id}/send`, { language: 'en-GB' })
  assert.equal(send.statusCode, 409); assert.equal(send.json().error.code, 'NEWSLETTER_AUDIENCE_NOT_READY')
})
