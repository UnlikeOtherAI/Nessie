import assert from 'node:assert/strict'
import test from 'node:test'
import { UoaRosterUnavailableError } from '@nessie/team-admin'
import { email, newsletterWorld, ROOT } from './newsletter-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('newsletter test uses only the live requester address and refuses unavailable identity', async t => {
  const f = await newsletterWorld(t)
  const sender = await f.mailbox('News')
  const campaign = await f.create({ start: { content: email(), kind: 'content' } })
  await f.send('PATCH', `${ROOT}/campaigns/${campaign.id}`, {
    fromName: 'News', senderConnectionId: sender.id, subject: 'Test',
  })
  await f.prisma.user.update({ where: { id: f.seed.manager.id }, data: { email: null, displayName: null } })
  f.world.resolveDisplays = async (_prisma, input) => {
    assert.deepEqual(input.userIds, [f.seed.manager.id])
    assert.equal(input.organizationId, f.seed.organizationId)
    assert.equal(input.teamId, f.seed.teamA)
    return [{ userId: f.seed.manager.id, subject: 'live-requester', displayName: 'Current person',
      email: 'Current@Example.test', avatarUrl: null, lifecycle: 'ACTIVE' }]
  }
  const url = `${ROOT}/campaigns/${campaign.id}/test`
  const sent = await f.send('POST', url, { language: 'en-GB' })
  assert.equal(sent.statusCode, 200, sent.body)
  assert.equal(sent.json().data.sentTo, 'current@example.test')
  assert.deepEqual(f.delivered[0]?.email.to, ['current@example.test'])
  const arbitrary = await f.send('POST', url, { language: 'en-GB', to: 'other@example.test' })
  assert.equal(arbitrary.statusCode, 400)
  f.world.resolveDisplays = async () => { throw new UoaRosterUnavailableError('fixture outage') }
  const unavailable = await f.send('POST', url, { language: 'en-GB' })
  assert.equal(unavailable.statusCode, 503)
  assert.equal(unavailable.json().error.code, 'UOA_PEOPLE_UNAVAILABLE')
  assert.equal(f.delivered.length, 1)
  assert.equal(await f.prisma.newsletterRecipient.count({ where: { campaignId: campaign.id } }), 0)
})
