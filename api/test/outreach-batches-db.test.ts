import assert from 'node:assert/strict'
import test from 'node:test'

import { OUTREACH_SEND_TOPIC, outreachBatchCardBlocks } from '@nessie/schemas'
import { outreachBatchPreview } from '@nessie/team-admin'

import { outreachWorld, ROOT, type OutreachWorld } from './outreach-fixture.js'

/**
 * Clients › Outreach batches through their routes (docs/standards/outreach.md)
 * against real Postgres and a stub CRM: who may set a batch up, the refusals
 * a batch's wording earns, the audience read as the person asking, the
 * preview that is the approval card, and the Send that admits only what that
 * person reviewed.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const future = () => new Date(Date.now() + 3_600_000).toISOString()

const refusal = async (f: OutreachWorld, method: 'PATCH' | 'POST', url: string, payload: unknown) => {
  const response = await f.send(method, url, payload)
  return [response.statusCode, response.json().error?.code]
}

dbTest('a batch is set up by the channel\'s managers, read by its team and refused what it may not say', async (t) => {
  const f = await outreachWorld(t)
  const list = await f.list('Regulars', [])
  const mail = { audience: { kind: 'list', listId: list.id }, endpointId: f.seed.endpoints.mail.id }
  const draft = await f.create({ ...mail, body: 'Ahoj {{first_name}}, v sobotu máme zavřeno.', subject: 'Zavřeno' })
  assert.deepEqual([draft.status, draft.channel, draft.revision, draft.sourceLanguage], ['draft', 'email', 0, 'en'])

  // A responder on the mailbox reads every batch of the team but does not write one.
  f.as(f.seed.responder.id)
  assert.equal((await f.get(`${ROOT}/batches`)).json().data.rows.length, 1)
  assert.equal((await f.batch(draft.id)).id, draft.id)
  assert.deepEqual(await refusal(f, 'POST', `${ROOT}/batches`, { ...mail, body: 'Hi', name: 'Mine', purpose: 'service',
    subject: 'Hi' }), [403, 'FORBIDDEN'])
  assert.deepEqual(await refusal(f, 'PATCH', `${ROOT}/batches/${draft.id}`, { expectedRevision: 0, name: 'Renamed' }),
    [403, 'FORBIDDEN'])

  // Another team's batch answers exactly as a missing one does.
  f.as(f.seed.outsider.id)
  const hidden = await f.get(`${ROOT}/batches/${draft.id}`)
  assert.deepEqual([hidden.statusCode, hidden.json().error.code], [404, 'OUTREACH_BATCH_NOT_FOUND'])
  assert.equal((await f.get(`${ROOT}/batches`)).json().data.rows.length, 0)

  f.as(f.seed.manager.id)
  const create = (input: Record<string, unknown>) => refusal(f, 'POST', `${ROOT}/batches`,
    { name: 'Refused', purpose: 'marketing', ...mail, ...input })
  assert.deepEqual(await create({ body: 'Dear {{First Name}}', subject: 'Hi' }), [400, 'OUTREACH_MERGE_FIELD_INVALID'])
  assert.deepEqual(await create({ body: 'Hi', subject: 'Hi', scheduledFor: new Date(Date.now() - 60_000).toISOString() }),
    [400, 'OUTREACH_SCHEDULE_IN_PAST'])
  assert.deepEqual(await create({ body: 'No subject' }), [400, 'VALIDATION_ERROR'])
  assert.deepEqual(await create({ body: 'x'.repeat(1_601), endpointId: f.sms.id }), [400, 'OUTREACH_BODY_TOO_LONG'])
  assert.deepEqual(await create({ body: 'Hi', endpointId: f.seed.endpoints.chat.id }),
    [409, 'OUTREACH_CHANNEL_UNSUPPORTED'])
  assert.deepEqual(await create({ body: 'Hi', endpointId: f.seed.endpoints.brandOne.id }),
    [409, 'OUTREACH_CHANNEL_UNSUPPORTED'])
  assert.deepEqual(await create({ body: 'Hi', subject: 'Hi', endpointId: f.seed.endpoints.sales.id }), [403, 'FORBIDDEN'])

  // A draft's edits: the wording starts the review over; a stale revision is refused.
  const renamed = await f.send('PATCH', `${ROOT}/batches/${draft.id}`, { expectedRevision: 0, name: 'Sobota' })
  assert.deepEqual([renamed.statusCode, renamed.json().data.revision], [200, 0])
  const reworded = await f.send('PATCH', `${ROOT}/batches/${draft.id}`,
    { body: 'Hej {{first_name}}, sobota = zavřeno, sry', expectedRevision: 0 })
  assert.deepEqual([reworded.statusCode, reworded.json().data.revision], [200, 1])
  assert.deepEqual(await refusal(f, 'PATCH', `${ROOT}/batches/${draft.id}`, { expectedRevision: 0, name: 'Old' }),
    [409, 'OUTREACH_REVISION_CONFLICT'])
  const scheduled = await f.create({ ...mail, body: 'Later', subject: 'Later', scheduledFor: future() })
  assert.ok(scheduled.scheduledFor)
})

dbTest('review reads the audience as the person asking, and its preview is the approval card', async (t) => {
  const f = await outreachWorld(t)
  f.person('r1', 'Jana Nováková', { consent: 'confirmed' })
  f.person('r2', 'Marek Horák', { consent: 'declined' })
  f.person('r3', 'Hidden from the reader', { consent: 'confirmed' }); f.crm.hidden.add('r3')
  f.person('r4', 'Nobody Home', { consent: 'confirmed', emails: [] })
  f.person('r5', 'Jürgen Weiß', { consent: 'confirmed' })
  f.person('r6', 'Unsure Ulla')
  await f.speaks('email', 'r1@example.test', 'cs')
  await f.speaks('email', 'r5@example.test', 'de')
  const list = await f.list('Regulars', ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'])
  const batch = await f.create({ audience: { kind: 'list', listId: list.id }, body: 'Hi {{first_name}}, we are closed on Saturday.',
    endpointId: f.seed.endpoints.mail.id, purpose: 'marketing', sourceLanguage: 'en', subject: 'Closed Saturday',
    translate: true })

  // Two records a call: the admin asks again until the preview is there.
  Object.assign(f.options.audienceLimits!, { budgetMs: 0, read: 2 })
  const answers = await f.review(batch.id)
  assert.deepEqual(answers.map((answer) => [answer.batch.audienceProgress.state, answer.batch.audienceProgress.looked]),
    [['resolving', 2], ['resolving', 4], ['resolving', 6], ['ready', 6]])
  const last = answers.at(-1)!
  assert.ok(last.preview)
  assert.equal(last.preview.recipients, 2)
  const { skipped } = last.preview
  assert.deepEqual([skipped.declined, skipped.notConfirmed, skipped.restricted, skipped.noAddress], [1, 1, 1, 1])
  const samples = Object.fromEntries(last.preview.languages.map((entry) => [entry.language, entry.sample]))
  assert.deepEqual(samples, {
    cs: { body: '[cs] Hi Jana, we are closed on Saturday.', subject: '[cs] Closed Saturday' },
    de: { body: '[de] Hi Jürgen, we are closed on Saturday.', subject: '[de] Closed Saturday' },
  })
  // Each language once, the body and the subject apart; nothing for the people left out.
  assert.equal(f.translations.length, 4)
  assert.deepEqual(last.preview.estimate, { byCountry: [], credits: null, currency: null, recipients: 2, segments: null,
    translations: 2 })
  // Every record was read from the CRM as the caller.
  assert.equal(new Set(f.crm.calls.filter((call) => call.method === 'get').map((call) => call.args)).size, 6)

  // The preview is what the approval card is made from, in any language the approver reads.
  const scope = { organizationId: f.seed.organizationId, teamId: f.seed.teamA }
  const stored = await outreachBatchPreview(f.prisma, scope, batch.id)
  assert.deepEqual(outreachBatchCardBlocks(last.preview, 'en-GB'), outreachBatchCardBlocks(stored, 'en-GB'))
  assert.deepEqual(outreachBatchCardBlocks(last.preview, 'cs'), outreachBatchCardBlocks(stored, 'cs'))

  // A colleague who may send from the mailbox reviews it as themselves, from the start.
  f.as(f.seed.responder.id)
  f.crm.hidden.delete('r3')
  const theirs = (await f.review(batch.id)).at(-1)!
  assert.equal(theirs.preview?.recipients, 3)
  const progress = (await f.prisma.outreachBatch.findUniqueOrThrow({ where: { id: batch.id } })).audienceProgress
  assert.equal((progress as { byUserId: string }).byUserId, f.seed.responder.id)

  // A batch that asks to translate on a team with no translation is refused, and says why.
  f.as(f.seed.manager.id)
  f.world.translator = null
  const untranslated = await f.create({ audience: { kind: 'list', listId: list.id }, body: 'Hallo {{first_name}}, Samstag geschlossn.',
    endpointId: f.seed.endpoints.mail.id, purpose: 'marketing', sourceLanguage: 'de', subject: 'Samstag', translate: true })
  Object.assign(f.options.audienceLimits!, { budgetMs: 5_000, read: 16 })
  const refused = await f.send('POST', `${ROOT}/batches/${untranslated.id}/review`, {})
  assert.deepEqual([refused.statusCode, refused.json().error.code], [409, 'OUTREACH_TRANSLATION_UNAVAILABLE'])
})

dbTest('a second review by the same manager prevents an older tab from sending different wording', async (t) => {
  const f = await outreachWorld(t)
  f.person('r1', 'Jana Nováková')
  const list = await f.list('Regulars', ['r1'])
  const batch = await f.create({ audience: { kind: 'list', listId: list.id },
    endpointId: f.seed.endpoints.mail.id, purpose: 'service', body: 'Hi {{first_name}}',
    subject: 'Hello', sourceLanguage: 'en', translate: true })
  const first = (await f.review(batch.id)).at(-1)!
  assert.equal(first.preview?.languages[0]?.sample.body, 'Hi Jana')

  await f.speaks('email', 'r1@example.test', 'cs')
  const second = (await f.review(batch.id, true)).at(-1)!
  assert.ok(second.batch.revision > first.batch.revision)
  assert.equal(second.preview?.languages[0]?.sample.body, '[cs] Hi Jana')
  const send = `${ROOT}/batches/${batch.id}/send`
  assert.deepEqual(await refusal(f, 'POST', send, { expectedRevision: first.batch.revision }),
    [409, 'OUTREACH_REVISION_CONFLICT'])
  assert.equal(await f.prisma.outreachSendAuthorityEpoch.count({ where: { batchId: batch.id } }), 0)
  assert.equal((await f.send('POST', send, { expectedRevision: second.batch.revision })).statusCode, 200)
})

dbTest('Send admits only the audience its presser read, once, and Cancel stops what is left', async (t) => {
  const f = await outreachWorld(t)
  f.person('r1', 'Jana Nováková', { phones: ['+420777123456'] })
  f.person('r2', 'Marek Horák', { phones: ['+420777654321'] })
  const list = await f.list('Regulars', ['r1', 'r2'])
  const batch = await f.create({ audience: { kind: 'list', listId: list.id }, endpointId: f.sms.id, purpose: 'service',
    body: 'Ahoj {{first_name}}, v sobotu máme zavřeno 🙏', sourceLanguage: 'cs' })
  const send = `${ROOT}/batches/${batch.id}/send`
  assert.deepEqual(await refusal(f, 'POST', send, { expectedRevision: 0 }), [409, 'OUTREACH_AUDIENCE_NOT_READY'])

  const review = (await f.review(batch.id)).at(-1)!
  // The texts are priced: UCS-2 for the emoji and the Czech letters, one segment each.
  assert.deepEqual(review.preview?.estimate, { byCountry: [{ country: 'CZ', credits: 1, recipients: 2, segments: 2 }],
    credits: 1, currency: 'EUR', recipients: 2, segments: 2, translations: 0 })
  assert.deepEqual(f.quotes.at(-1)?.recipients.map((recipient) => recipient.address).sort(),
    ['+420777123456', '+420777654321'])

  // The audience is the reading of whoever sends: a colleague must review it as themselves.
  f.as(f.seed.responder.id)
  assert.deepEqual(await refusal(f, 'POST', send, { expectedRevision: review.batch.revision }),
    [409, 'OUTREACH_AUDIENCE_NOT_READY'])
  f.as(f.seed.manager.id)
  assert.deepEqual(await refusal(f, 'POST', send, { expectedRevision: 3 }), [409, 'OUTREACH_REVISION_CONFLICT'])
  const sent = await f.send('POST', send, { expectedRevision: review.batch.revision })
  assert.equal(sent.statusCode, 200)
  assert.equal(sent.json().data.status, 'sending')
  const stored = await f.prisma.outreachBatch.findUniqueOrThrow({ where: { id: batch.id },
    include: { currentAuthority: true } })
  assert.equal(stored.currentAuthority?.userId, f.seed.manager.id)
  assert.equal(stored.approvedByUserId, f.seed.manager.id)
  const jobs = await f.prisma.queueJob.findMany({ where: { topic: OUTREACH_SEND_TOPIC,
    payload: { path: ['batchId'], equals: batch.id } } })
  assert.equal(jobs.length, 1)

  assert.deepEqual(await refusal(f, 'POST', send, { expectedRevision: 0 }), [409, 'OUTREACH_NOT_SENDABLE'])
  assert.deepEqual(await refusal(f, 'PATCH', `${ROOT}/batches/${batch.id}`, { expectedRevision: 0, name: 'Late' }),
    [409, 'OUTREACH_NOT_EDITABLE'])

  // Who it goes to, a page at a time; searched by name.
  const recipients = (await f.get(`${ROOT}/batches/${batch.id}/recipients?limit=1`)).json().data
  assert.deepEqual([recipients.rows.length, recipients.meta.hasMore], [1, true])
  const marek = (await f.get(`${ROOT}/batches/${batch.id}/recipients?q=hor%C3%A1k`)).json().data
  assert.deepEqual(marek.rows.map((row: { address: string }) => row.address), ['+420777654321'])

  // A responder on the number may stop it; nothing the provider took is recalled, the rest is not sent.
  f.as(f.seed.responder.id)
  const cancelled = await f.send('POST', `${ROOT}/batches/${batch.id}/cancel`, {})
  assert.equal(cancelled.statusCode, 200)
  assert.equal(cancelled.json().data.cancelRequested, true)
  assert.deepEqual(await refusal(f, 'POST', `${ROOT}/batches/${batch.id}/resume`, {}), [409, 'OUTREACH_NOT_RESUMABLE'])
})
