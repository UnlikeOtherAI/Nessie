import assert from 'node:assert/strict'
import test from 'node:test'
import { NewsletterCampaignSchema, NewsletterResumeProgressSchema, NewsletterSendAuthorizationSchema } from '@nessie/schemas'
import { newsletterWorld, ROOT } from './newsletter-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('campaign report permission read and explicit resume use the existing selected-team routes', async t => {
  const f = await newsletterWorld(t)
  for (let i = 0; i < 18; i++) f.person(`r${i}`, `Customer ${i}`)
  const list = await f.list('Readers', Array.from({ length: 18 }, (_, i) => `r${i}`))
  const sender = await f.mailbox('News')
  const draft = await f.draft({ listId: list.id, senderId: sender.id })
  await f.audience(draft.id)
  const sent = await f.send('POST', `${ROOT}/campaigns/${draft.id}/send`, { language: 'en-GB' })
  assert.equal(sent.statusCode, 200, sent.body)
  NewsletterCampaignSchema.parse(sent.json().data)
  await f.prisma.newsletterCampaign.update({ where: { id: draft.id }, data: { authorizationPause: 'required' } })
  const url = `${ROOT}/campaigns/${draft.id}`
  const status = await f.get(`${url}/send-authorization`)
  assert.equal(status.statusCode, 200, status.body)
  const authorization = NewsletterSendAuthorizationSchema.parse(status.json().data)
  assert.equal(authorization.status, 'required')
  const body = { expectedEpochId: authorization.epochId, contentRevision: authorization.contentRevision,
    senderConnectionId: sender.id, senderAddress: sender.address }
  const first = await f.send('POST', `${url}/resume`, body)
  assert.equal(first.statusCode, 200, first.body)
  const progress = NewsletterResumeProgressSchema.parse(first.json().data)
  assert.equal(progress.checked, 16)
  assert.equal(progress.complete, false)
  const final = await f.send('POST', `${url}/resume`, { ...body, reviewId: progress.reviewId })
  assert.equal(final.statusCode, 200, final.body)
  assert.equal(NewsletterResumeProgressSchema.parse(final.json().data).complete, true)
  const after = NewsletterSendAuthorizationSchema.parse((await f.get(`${url}/send-authorization`)).json().data)
  assert.equal(after.status, 'active')
  assert.notEqual(after.epochId, authorization.epochId)
  NewsletterCampaignSchema.parse((await f.get(url)).json().data)
  f.as(f.seed.outsider.id)
  assert.equal((await f.get(`${url}/send-authorization`)).statusCode, 404)
  assert.equal((await f.send('POST', `${url}/resume`, body)).statusCode, 404)
})
