import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma } from '@prisma/client'

import { NEWSLETTER_FOLLOW_UP_TOPIC, NEWSLETTER_PUBLIC_PATHS, NewsletterPublicUnsubscribeSchema } from '@nessie/schemas'
import {
  issueNewsletterAssetToken,
  NEWSLETTER_FOLLOW_UP_DELAY_MS,
  recordNewsletterClick,
  recordNewsletterOpen,
  unsubscribeNewsletterRecipient,
} from '@nessie/team-admin'

import { AUTH_SECRET, newsletterWorld, ROOT, sentCampaign, type NewsletterWorld } from './newsletter-fixture.js'

/**
 * The addresses a sent email names (docs/standards/newsletter.md → "Public
 * addresses", "Leaving, and coming back") against real Postgres. Nobody is
 * signed in: each request is authenticated by the token in its path, counts
 * the fact where it is read, and counts a person once however often they do
 * a thing.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const open = (f: NewsletterWorld, recipientId: string, method: 'GET' | 'HEAD' = 'GET') =>
  f.app.inject({ method, url: NEWSLETTER_PUBLIC_PATHS.open(f.token(recipientId)) })
const click = (f: NewsletterWorld, recipientId: string, index: number | string) =>
  f.app.inject({ method: 'GET', url: `/api/newsletter/c/${f.token(recipientId)}/${index}` })
const unsubscribeUrl = (f: NewsletterWorld, recipientId: string) =>
  NEWSLETTER_PUBLIC_PATHS.unsubscribeApi(f.token(recipientId))
const page = async (f: NewsletterWorld, recipientId: string) =>
  NewsletterPublicUnsubscribeSchema.parse((await f.app.inject({ method: 'GET', url: unsubscribeUrl(f, recipientId) })).json().data)
/** The unsubscribe page posts JSON from the admin's origin, with no session. */
const leave = (f: NewsletterWorld, recipientId: string, payload: unknown) =>
  f.app.inject({ method: 'POST', url: unsubscribeUrl(f, recipientId), payload: payload as object })
const counts = async (f: NewsletterWorld, campaignId: string) => {
  const row = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: campaignId } })
  return {
    clicked: row.clickedCount, opened: row.openedCount, unsubscribedAll: row.unsubscribedAllCount,
    unsubscribedList: row.unsubscribedListCount,
  }
}
const events = (f: NewsletterWorld, campaignId: string, kind: 'click' | 'open') =>
  f.prisma.newsletterEvent.count({ where: { campaignId, kind } })
const row = (f: NewsletterWorld, recipientId: string) =>
  f.prisma.newsletterRecipient.findUniqueOrThrow({ where: { id: recipientId } })

dbTest('an open is counted once a look, and a person once a campaign', async (t) => {
  const f = await newsletterWorld(t)
  const campaign = await sentCampaign(f)
  const jana = campaign.recipient('r1').id
  const first = await open(f, jana)
  assert.equal(first.statusCode, 200)
  assert.equal(first.headers['content-type'], 'image/gif'); assert.equal(first.headers['cache-control'], 'no-store')
  assert.equal(first.rawPayload.subarray(0, 6).toString(), 'GIF89a'); assert.equal(first.rawPayload.length, 42)
  let recipient = await row(f, jana)
  assert.equal(recipient.openCount, 1); assert.ok(recipient.firstOpenedAt && recipient.lastOpenedAt)
  assert.deepEqual([await events(f, campaign.id, 'open'), (await counts(f, campaign.id)).opened], [1, 1])

  // A mail app and its proxies ask for the picture in bursts: within the minute it is the same look.
  for (let burst = 0; burst < 4; burst += 1) assert.equal((await open(f, jana)).statusCode, 200)
  assert.deepEqual([(await row(f, jana)).openCount, await events(f, campaign.id, 'open')], [1, 1])
  // Somebody only checking that the address is there is not a reader.
  assert.equal((await open(f, campaign.recipient('r2').id, 'HEAD')).statusCode, 404)
  assert.equal((await row(f, campaign.recipient('r2').id)).openCount, 0)

  // Opened again later: another look by the same person. The total moves; the unique count does not.
  await f.prisma.newsletterRecipient.update({ where: { id: jana }, data: {
    lastOpenedAt: new Date(Date.now() - 120_000) } })
  await open(f, jana)
  recipient = await row(f, jana)
  assert.equal(recipient.openCount, 2)
  assert.deepEqual([await events(f, campaign.id, 'open'), (await counts(f, campaign.id)).opened], [2, 1])
  await open(f, campaign.recipient('r2').id)
  assert.deepEqual([await events(f, campaign.id, 'open'), (await counts(f, campaign.id)).opened], [3, 2])

  // A copy that never reached a mail server has nothing to open; the pixel says nothing either way.
  await f.prisma.newsletterRecipient.update({ where: { id: campaign.recipient('r3').id }, data: { state: 'failed' } })
  assert.equal((await open(f, campaign.recipient('r3').id)).statusCode, 200)
  assert.equal((await row(f, campaign.recipient('r3').id)).openCount, 0)

  // Anything that was not signed here for a recipient, or names one that is gone, is the same plain 404.
  const token = f.token(jana)
  const gone = f.token('6f0f3f0e-0000-4000-8000-000000000000')
  for (const path of [
    '/api/newsletter/o/nonsense.gif', `/api/newsletter/o/${token}`, `/api/newsletter/o/${token}x.gif`,
    `/api/newsletter/o/${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}.gif`, `/api/newsletter/o/${gone}.gif`,
    `/api/newsletter/o/${issueNewsletterAssetToken(jana, AUTH_SECRET)}.gif`,
  ]) {
    const refused = await f.app.inject({ method: 'GET', url: path })
    assert.equal(refused.statusCode, 404, path); assert.equal(refused.body, '')
  }
  assert.equal(await events(f, campaign.id, 'open'), 3)
})

dbTest('a click is counted and leads to its place in the campaign’s own link table, and nowhere else', async (t) => {
  const f = await newsletterWorld(t)
  const campaign = await sentCampaign(f)
  const jana = campaign.recipient('r1').id
  const first = await click(f, jana, 0)
  assert.equal(first.statusCode, 302); assert.equal(first.headers.location, 'https://acme.test/menu')
  assert.equal(first.headers['cache-control'], 'no-store')
  let recipient = await row(f, jana)
  // Somebody who clicks has the email open, even when their mail app never loaded the pixel.
  assert.deepEqual([recipient.clickCount, recipient.openCount], [1, 0])
  assert.ok(recipient.firstClickedAt && recipient.firstOpenedAt)
  assert.deepEqual(await counts(f, campaign.id), { clicked: 1, opened: 1, unsubscribedAll: 0, unsubscribedList: 0 })

  assert.equal((await click(f, jana, 1)).headers.location, 'https://acme.test/order')
  assert.equal((await click(f, jana, 1)).statusCode, 302)
  recipient = await row(f, jana)
  assert.equal(recipient.clickCount, 3)
  assert.deepEqual([await events(f, campaign.id, 'click'), await events(f, campaign.id, 'open')], [3, 0])
  assert.deepEqual(await counts(f, campaign.id), { clicked: 1, opened: 1, unsubscribedAll: 0, unsubscribedList: 0 })
  const links = await f.prisma.newsletterEvent.groupBy({ by: ['linkIndex'], where: { campaignId: campaign.id }, _count: { _all: true } })
  assert.deepEqual(links.map((entry) => [entry.linkIndex, entry._count._all]).sort(), [[0, 1], [1, 2]])

  // The pictures load a moment after the click: that is a look of its own, by somebody already counted.
  assert.equal((await open(f, jana)).statusCode, 200)
  recipient = await row(f, jana)
  assert.deepEqual([recipient.openCount, await events(f, campaign.id, 'open'), (await counts(f, campaign.id)).opened], [1, 1, 1])

  // A link checker asking where a link leads is told, and is not somebody pressing it.
  const checked = await f.app.inject({ method: 'HEAD', url: `/api/newsletter/c/${f.token(campaign.recipient('r3').id)}/1` })
  assert.deepEqual([checked.statusCode, checked.headers.location], [302, 'https://acme.test/order'])
  assert.equal((await row(f, campaign.recipient('r3').id)).clickCount, 0)
  assert.equal(await events(f, campaign.id, 'click'), 3)

  // Somebody who opened it first is still one opener after clicking.
  const marek = campaign.recipient('r2').id
  await open(f, marek); await click(f, marek, 0)
  assert.deepEqual(await counts(f, campaign.id), { clicked: 2, opened: 2, unsubscribedAll: 0, unsubscribedList: 0 })

  // A request names a place in the table and nothing else: this is not a redirector.
  for (const index of [2, 99, 'abc', '-1', '1.5', '0x1', `0?to=https://evil.test`, '00000']) {
    const refused = await click(f, jana, index)
    if (index === '0?to=https://evil.test') {
      assert.equal(refused.headers.location, 'https://acme.test/menu')
    } else {
      assert.equal(refused.statusCode, 404, String(index)); assert.equal(refused.body, '')
    }
  }
  for (const path of ['/api/newsletter/c/nonsense/0', `/api/newsletter/c/${f.token(jana)}x/0`,
    `/api/newsletter/c/${f.token('6f0f3f0e-0000-4000-8000-000000000000')}/0`]) {
    assert.equal((await f.app.inject({ method: 'GET', url: path })).statusCode, 404, path)
  }
  // The one extra click above is the only thing those requests changed.
  assert.equal(await events(f, campaign.id, 'click'), 5)
})

dbTest('leaving takes effect at once, a person counts once, and coming back undoes it', async (t) => {
  const f = await newsletterWorld(t)
  const campaign = await sentCampaign(f)
  const jana = campaign.recipient('r1')
  const other = await f.list('Wholesale', [])
  const skipList = () => f.prisma.newsletterSuppression.findMany({
    where: { teamId: f.seed.teamA, email: jana.email }, orderBy: { scopeKey: 'asc' },
  })
  // The page is told only what the email's holder already knows.
  assert.deepEqual(await page(f, jana.id), { email: 'r1@example.test', scope: null, teamName: 'Acme Coffee' })

  const left = await leave(f, jana.id, { reason: 'tooMany', scope: 'list' })
  assert.equal(left.statusCode, 200, left.body); assert.equal(left.headers['cache-control'], 'no-store')
  assert.deepEqual(left.json().data, { email: 'r1@example.test', scope: 'list', teamName: 'Acme Coffee' })
  assert.deepEqual((await skipList()).map((entry) => [entry.kind, entry.scopeKey, entry.listId,
    entry.reason, entry.campaignId,
    entry.authorityId, entry.providerRecordId]),
  [['unsubscribed', campaign.list.id, campaign.list.id, 'tooMany', campaign.id, f.authority.id, 'r1']])
  let recipient = await row(f, jana.id)
  assert.deepEqual([recipient.unsubscribeScope, recipient.unsubscribeReason], ['list', 'tooMany']); assert.ok(recipient.unsubscribedAt)
  assert.deepEqual(await counts(f, campaign.id), { clicked: 0, opened: 0, unsubscribedAll: 0, unsubscribedList: 1 })

  // Asking twice changes nothing but a reason given late.
  await leave(f, jana.id, { reason: null, scope: 'list' })
  await leave(f, jana.id, { reason: 'notRelevant', scope: 'list' })
  assert.deepEqual(await counts(f, campaign.id), { clicked: 0, opened: 0, unsubscribedAll: 0, unsubscribedList: 1 })
  assert.equal((await row(f, jana.id)).unsubscribeReason, 'notRelevant')
  assert.equal((await skipList()).length, 1)

  // Widening from the list to everything moves the person from one count to the other.
  assert.equal((await leave(f, jana.id, { reason: null, scope: 'all' })).json().data.scope, 'all')
  assert.deepEqual(await counts(f, campaign.id), { clicked: 0, opened: 0, unsubscribedAll: 1, unsubscribedList: 0 })
  recipient = await row(f, jana.id)
  assert.deepEqual([recipient.unsubscribeScope, recipient.unsubscribeReason], ['all', 'notRelevant'])
  assert.deepEqual((await skipList()).map((entry) => entry.scopeKey).sort(), ['all', campaign.list.id].sort())
  // Narrowing is not a thing: they are still off everything.
  assert.equal((await leave(f, jana.id, { reason: null, scope: 'list' })).json().data.scope, 'all')
  assert.deepEqual(await counts(f, campaign.id), { clicked: 0, opened: 0, unsubscribedAll: 1, unsubscribedList: 0 })

  // The next campaign skips them, to this list and to any other.
  const sender = campaign.sender
  for (const listId of [campaign.list.id, other.id]) {
    if (listId === other.id) await f.join(other.id, ['r1'])
    const next = await f.draft({ listId, name: 'Next', senderId: sender.id })
    assert.equal((await f.audience(next.id)).at(-1)?.skipped.unsubscribed, 1)
  }

  // Coming back lifts their own stops for this list and for everything; a bounce and another list's stop stay.
  const keep = (kind: 'bounced' | 'unsubscribed', scopeKey: string) => f.prisma.newsletterSuppression.create({ data: {
    organizationId: f.seed.organizationId, teamId: f.seed.teamA, email: jana.email, kind, scopeKey,
    listId: scopeKey === 'all' ? null : scopeKey,
  } })
  await keep('bounced', 'all'); await keep('unsubscribed', other.id)
  const back = await f.app.inject({ method: 'POST', url: `${unsubscribeUrl(f, jana.id)}/resubscribe`, payload: {} })
  assert.equal(back.statusCode, 200, back.body)
  assert.deepEqual(back.json().data, { email: 'r1@example.test', scope: null, teamName: 'Acme Coffee' })
  assert.deepEqual((await skipList()).map((entry) => [entry.kind, entry.scopeKey]).sort(),
    [['bounced', 'all'], ['unsubscribed', other.id]].sort())
  recipient = await row(f, jana.id)
  assert.deepEqual([recipient.unsubscribedAt, recipient.unsubscribeScope, recipient.unsubscribeReason],
    [null, null, null])
  assert.deepEqual(await counts(f, campaign.id), { clicked: 0, opened: 0, unsubscribedAll: 0, unsubscribedList: 0 })
  // Twice is the same as once, and leaving again counts again, once.
  await f.app.inject({ method: 'POST', url: `${unsubscribeUrl(f, jana.id)}/resubscribe`, payload: {} })
  assert.deepEqual(await counts(f, campaign.id), { clicked: 0, opened: 0, unsubscribedAll: 0, unsubscribedList: 0 })
  await leave(f, jana.id, { reason: 'other', scope: 'all' })
  assert.deepEqual(await counts(f, campaign.id), { clicked: 0, opened: 0, unsubscribedAll: 1, unsubscribedList: 0 })

  // What the body must say, and what a token must be.
  for (const payload of [{}, { scope: 'list' }, { reason: 'tooMany', scope: 'everything' }, { reason: 'because', scope: 'list' }]) {
    const refused = await leave(f, campaign.recipient('r2').id, payload)
    assert.equal(refused.statusCode, 400, JSON.stringify(payload)); assert.equal(refused.json().error.code, 'VALIDATION_ERROR')
  }
  assert.equal((await row(f, campaign.recipient('r2').id)).unsubscribedAt, null)
  for (const token of ['nonsense', `${f.token(jana.id)}x`, f.token('6f0f3f0e-0000-4000-8000-000000000000'),
    issueNewsletterAssetToken(jana.id, AUTH_SECRET)]) {
    for (const refused of [
      await f.app.inject({ method: 'GET', url: `/api/newsletter/unsubscribe/${token}` }),
      await f.app.inject({ method: 'POST', url: `/api/newsletter/unsubscribe/${token}`, payload: { reason: null, scope: 'all' } }),
      await f.app.inject({ method: 'POST', url: `/api/newsletter/unsubscribe/${token}/resubscribe`, payload: {} }),
    ]) {
      assert.equal(refused.statusCode, 404, token); assert.equal(refused.json().error.code, 'NEWSLETTER_UNSUBSCRIBE_LINK_INVALID')
    }
  }
})

dbTest('a mail app’s own unsubscribe leaves the list, in either encoding a form has', async (t) => {
  const f = await newsletterWorld(t)
  const campaign = await sentCampaign(f)
  const form = (recipientId: string, contentType: string, payload: string) => f.app.inject({
    method: 'POST', url: unsubscribeUrl(f, recipientId), headers: { 'content-type': contentType }, payload,
  })
  const multipart = (field: string, value: string) =>
    `--edge\r\nContent-Disposition: form-data; name="${field}"\r\n\r\n${value}\r\n--edge--\r\n`

  const urlencoded = await form(campaign.recipient('r1').id, 'application/x-www-form-urlencoded', 'List-Unsubscribe=One-Click')
  assert.equal(urlencoded.statusCode, 200, urlencoded.body)
  assert.equal(urlencoded.json().data.scope, 'list')
  const first = await row(f, campaign.recipient('r1').id)
  assert.deepEqual([first.unsubscribeScope, first.unsubscribeReason], ['list', null])
  const asMultipart = await form(campaign.recipient('r2').id, 'multipart/form-data; boundary=edge', multipart('List-Unsubscribe', 'One-Click'))
  assert.equal(asMultipart.statusCode, 200, asMultipart.body)
  assert.equal((await row(f, campaign.recipient('r2').id)).unsubscribeScope, 'list')
  assert.deepEqual(await counts(f, campaign.id), { clicked: 0, opened: 0, unsubscribedAll: 0, unsubscribedList: 2 })
  // The mail app's button, then the page with a reason: one person, and now the report knows why.
  await leave(f, campaign.recipient('r1').id, { reason: 'neverSignedUp', scope: 'list' })
  assert.equal((await row(f, campaign.recipient('r1').id)).unsubscribeReason, 'neverSignedUp')
  assert.equal((await counts(f, campaign.id)).unsubscribedList, 2)

  // A form that does not say so unsubscribes nobody.
  const jiri = campaign.recipient('r3').id
  for (const [contentType, payload] of [
    ['application/x-www-form-urlencoded', 'scope=all'],
    ['application/x-www-form-urlencoded', 'List-Unsubscribe=Maybe'],
    ['application/x-www-form-urlencoded', ''],
    ['multipart/form-data; boundary=edge', multipart('Other', 'One-Click')],
    ['multipart/form-data', multipart('List-Unsubscribe', 'One-Click')],
  ] as const) {
    assert.equal((await form(jiri, contentType, payload)).statusCode, 400, `${contentType} ${payload}`)
  }
  assert.equal((await row(f, jiri)).unsubscribedAt, null)
  // No other route of the API takes a form body because this one does.
  const elsewhere = await f.app.inject({
    method: 'POST', url: `${ROOT}/campaigns`, headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://app.example.test' },
    payload: 'name=x',
  })
  assert.equal(elsewhere.statusCode, 415)
  // And uploads keep their own reader of multipart everywhere else.
  const upload = await f.app.inject({
    method: 'POST', url: `${ROOT}/campaigns`, payload: multipart('List-Unsubscribe', 'One-Click'),
    headers: { 'content-type': 'multipart/form-data; boundary=edge', origin: 'https://app.example.test' },
  })
  assert.equal(upload.statusCode, 415); assert.equal(upload.json().error.code, 'UNSUPPORTED_MEDIA_TYPE')

  // A campaign whose list is gone has no "this list" to leave: the person still asked for the mail to stop.
  await f.prisma.commsContactList.delete({ where: { id: campaign.list.id } })
  assert.equal((await form(jiri, 'application/x-www-form-urlencoded', 'List-Unsubscribe=One-Click')).json().data.scope, 'all')
  assert.deepEqual((await f.prisma.newsletterSuppression.findMany({ where: { email: 'r3@example.test', teamId: f.seed.teamA } }))
    .map((entry) => [entry.scopeKey, entry.listId]), [['all', null]])
})

dbTest('what recipients do is told to the campaign’s follow-up agent later, once a window', async (t) => {
  const f = await newsletterWorld(t)
  const campaign = await sentCampaign(f)
  const jobs = () => f.jobs(campaign.id, NEWSLETTER_FOLLOW_UP_TOPIC)
  // Nobody follows up: nothing is queued, whatever happens.
  await open(f, campaign.recipient('r1').id); await click(f, campaign.recipient('r1').id, 0)
  await leave(f, campaign.recipient('r1').id, { reason: null, scope: 'list' })
  assert.equal((await jobs()).length, 0)

  // The team's default, then the list's own, then the campaign's: any of them is somebody to tell.
  const agent = await f.agent('Juno')
  const settings = await f.send('PUT', `${ROOT}/settings`, { defaultAgentId: agent.id })
  assert.equal(settings.statusCode, 200, settings.body)
  const before = Date.now()
  await open(f, campaign.recipient('r2').id)
  const [queued] = await jobs()
  assert.ok(queued)
  assert.deepEqual(queued.payload, { campaignId: campaign.id })
  const keyAt = (at: number) => `newsletter-follow-up:${campaign.id}:${Math.floor(at / NEWSLETTER_FOLLOW_UP_DELAY_MS)}`
  assert.ok([keyAt(before), keyAt(Date.now())].includes(queued.idempotencyKey ?? ''), String(queued.idempotencyKey))
  // It waits ten minutes, so a burst is one telling.
  const wait = queued.enqueuedAt.getTime() - before
  assert.ok(wait > NEWSLETTER_FOLLOW_UP_DELAY_MS - 5_000 && wait < NEWSLETTER_FOLLOW_UP_DELAY_MS + 60_000, String(wait))
  await click(f, campaign.recipient('r2').id, 1); await open(f, campaign.recipient('r3').id)
  await leave(f, campaign.recipient('r3').id, { reason: 'other', scope: 'all' })
  const bucket = (at: Date) => Math.floor(at.getTime() / NEWSLETTER_FOLLOW_UP_DELAY_MS)
  const keys = new Set((await jobs()).map((job) => job.idempotencyKey))
  // One job a window: at most two when the burst above happened to straddle a boundary.
  assert.ok(keys.size >= 1 && keys.size <= 2, [...keys].join())
  assert.ok([...keys].every((key) => key?.startsWith(`newsletter-follow-up:${campaign.id}:`)))

  // Each window has its own job, keyed by the window the activity fell in.
  const later = new Date(Date.now() + 3 * NEWSLETTER_FOLLOW_UP_DELAY_MS)
  const muchLater = new Date(later.getTime() + 2 * NEWSLETTER_FOLLOW_UP_DELAY_MS)
  await f.prisma.newsletterRecipient.updateMany({ where: { campaignId: campaign.id }, data: { lastOpenedAt: null } })
  assert.equal(await recordNewsletterOpen(f.prisma, campaign.recipient('r1').id, later), 'counted')
  assert.equal(await recordNewsletterClick(f.prisma, campaign.recipient('r1').id, 0, later), 'https://acme.test/menu')
  assert.equal(await recordNewsletterOpen(f.prisma, campaign.recipient('r2').id, muchLater), 'counted')
  const all = new Set((await jobs()).map((job) => job.idempotencyKey))
  assert.ok(all.has(`newsletter-follow-up:${campaign.id}:${bucket(later)}`))
  assert.ok(all.has(`newsletter-follow-up:${campaign.id}:${bucket(muchLater)}`))
  assert.equal(all.size, keys.size + 2)

  // A list's agent and a campaign's own are found the same way, with no default at all.
  await f.send('PUT', `${ROOT}/settings`, { defaultAgentId: null })
  const quiet = await sentCampaign(f, ['q1', 'q2'])
  await open(f, quiet.recipient('q1').id)
  assert.equal((await f.jobs(quiet.id, NEWSLETTER_FOLLOW_UP_TOPIC)).length, 0)
  const forList = await f.send('PUT', `${ROOT}/settings/list-agents/${quiet.list.id}`, { agentId: agent.id })
  assert.equal(forList.statusCode, 200, forList.body)
  assert.equal((await unsubscribeNewsletterRecipient(f.prisma, { reason: null, recipientId: quiet.recipient('q1').id, scope: 'list' }))?.scope, 'list')
  assert.equal((await f.jobs(quiet.id, NEWSLETTER_FOLLOW_UP_TOPIC)).length, 1)
  const own = await sentCampaign(f, ['o1'])
  await f.send('PATCH', `${ROOT}/campaigns/${own.id}`, { agentId: agent.id })
  await click(f, own.recipient('o1').id, 0)
  assert.equal((await f.jobs(own.id, NEWSLETTER_FOLLOW_UP_TOPIC)).length, 1)
})


dbTest('unsubscribe branding preserves rendered history and otherwise uses the campaign sender name', async t => {
  const f = await newsletterWorld(t)
  const campaign = await sentCampaign(f)
  const recipient = campaign.recipient('r1')
  const stored = await f.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: campaign.id } })
  const context = stored.sendContext as Prisma.JsonObject
  await f.prisma.newsletterCampaign.update({ where: { id: campaign.id }, data: {
    fromName: 'Product sender', sendContext: { ...context, teamName: 'Historical rendered sender' } } })
  assert.equal((await page(f, recipient.id)).teamName, 'Historical rendered sender')
  await f.prisma.newsletterCampaign.update({ where: { id: campaign.id }, data: { sendContext: Prisma.DbNull } })
  assert.equal((await page(f, recipient.id)).teamName, 'Product sender')
})
