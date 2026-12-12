import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { AgentCardBlockSchema, outreachBatchCardBlocks } from '@nessie/schemas'

import { admitOutreachBatch } from '../src/outreach/admission.js'
import { createOutreachBatch, updateOutreachBatch } from '../src/outreach/batch.js'
import { outreachBatchPreview } from '../src/outreach/preview.js'
import { prepareOutreachRenderings, type OutreachTranslatePort } from '../src/outreach/render.js'
import { beginOutreachAudience, commitOutreachAudienceStep } from '../src/outreach/audience.js'
import { outreachAudienceProgress } from '../src/outreach/rows.js'
import { updateOutreachSettings } from '../src/outreach/settings.js'
import { outreachFixture } from './outreach-fixture.js'

test('a restarted audience rejects an in-flight step from the same person at the old position', async (t) => {
  const f = await outreachFixture(t)
  const ready = await f.readyBatch({ audience: { kind: 'addresses', items: [{ to: '+420601000010', name: 'Eva' }] } })
  const first = await beginOutreachAudience(f.prisma, f.scope, ready.id, null)
  const second = await beginOutreachAudience(f.prisma, f.scope, ready.id, null)
  assert.equal(second.revision, first.revision + 1)
  const result = await commitOutreachAudienceStep(f.prisma, f.scope, ready.id,
    { ...outreachAudienceProgress(first)!, revision: first.revision },
    { candidates: [], looked: 1, next: null, noAddress: 1, restricted: 0 })
  assert.equal(result.audienceState, 'resolving')
  assert.equal(outreachAudienceProgress(result)?.looked, 0)
})

test('changing team opt-out wording cannot change an already reviewed SMS', async (t) => {
  const f = await outreachFixture(t)
  await updateOutreachSettings(f.prisma, f.scope, { smsOptOutLine: { cs: 'Odhlášení: STOP' } })
  const batch = await f.readyBatch({ audience: { kind: 'addresses', items: [{ to: '+420601000010', name: 'Eva' }] },
    sourceLanguage: 'cs', body: 'Ahoj {{first_name}}' })
  // Seed the prepared, consent-checked marketing audience; this case exercises the frozen wording.
  await f.prisma.outreachBatch.update({ where: { id: batch.id }, data: { purpose: 'marketing' } })
  await prepareOutreachRenderings(f.prisma, f.scope, batch.id, {})
  const before = await outreachBatchPreview(f.prisma, f.scope, batch.id)
  await updateOutreachSettings(f.prisma, f.scope, { smsOptOutLine: { cs: 'Nové znění: STOP' } })
  const after = await outreachBatchPreview(f.prisma, f.scope, batch.id)
  assert.deepEqual(after, before)
  assert.equal(after.languages[0]?.sample?.body, 'Ahoj Eva\nOdhlášení: STOP')
})

test('the audience pass normalises, de-duplicates and says why each person is left out', async (t) => {
  const f = await outreachFixture(t)
  const batch = await f.readyBatch({ audience: { kind: 'addresses', items: [
    { name: 'Jana Nováková', to: '+420 601 123 456' },
    { name: 'Jana again', to: '+420601123456' },
    { name: 'No country', to: '601 123 456' },
    { name: 'Kurt', to: '+49 151 2345 6789' },
  ] }, body: 'Hi {{first_name}}, your {{slot}} table is gone, sorry!!', fields: { slot: 'Saturday' } })
  assert.equal(batch.audienceState, 'ready')
  assert.equal(batch.recipientCount, 2)
  const progress = batch.audienceProgress as { skipped: Record<string, number> }
  assert.equal(progress.skipped.duplicate, 1)
  assert.equal(progress.skipped.noAddress, 1)
  const rows = await f.prisma.outreachRecipient.findMany({ where: { batchId: batch.id }, orderBy: { address: 'asc' } })
  assert.deepEqual(rows.map((row) => [row.address, (row.fields as Record<string, string>).first_name]),
    [['+420601123456', 'Jana'], ['+4915123456789', 'Kurt']])
})

test('a recipient with no value for a field the message names is left out, never sent "Dear ,"', async (t) => {
  const f = await outreachFixture(t)
  const batch = await f.readyBatch({ audience: { kind: 'addresses', items: [
    { fields: { booking: 'B-12' }, name: 'Eva', to: '+420601000001' },
    { name: 'Petr', to: '+420601000002' },
  ] }, body: 'Ahoj {{first_name}}, rezervace {{booking}} je zrušená.' })
  assert.equal(batch.recipientCount, 1)
  assert.equal((batch.audienceProgress as { skipped: Record<string, number> }).skipped.missingField, 1)
})

test('marketing reaches only confirmed consent; service only stops at the hard stops', async (t) => {
  const f = await outreachFixture(t)
  const marketing = await f.readyBatch({ audience: { kind: 'addresses', items: [{ name: 'Ola', to: '+420601000003' }] },
    purpose: 'marketing' })
  assert.equal(marketing.recipientCount, 0, 'a plain address has no confirmed consent')
  assert.equal((marketing.audienceProgress as { skipped: Record<string, number> }).skipped.notConfirmed, 1)
  const service = await f.readyBatch({ audience: { kind: 'addresses', items: [{ name: 'Ola', to: '+420601000003' }] } })
  assert.equal(service.recipientCount, 1)
})

test('another team’s channel and a WhatsApp batch without a template are refused', async (t) => {
  const f = await outreachFixture(t)
  const foreign = await f.prisma.commsEndpoint.create({ data: { address: '+447700900999', externalAccountId: randomUUID(),
    label: 'Other team', organizationId: f.organization.id, provider: 'sms', status: 'active', teamId: f.otherTeam.id } })
  const input = { audience: { kind: 'addresses' as const, items: [{ to: '+420601000004' }] }, body: 'Hello',
    endpointId: foreign.id, name: 'x', purpose: 'service' as const }
  await assert.rejects(createOutreachBatch(f.prisma, f.scope, input, { status: 'draft' }),
    { code: 'OUTREACH_SENDER_UNAVAILABLE' })
  const whatsapp = await f.prisma.commsEndpoint.create({ data: { address: '+447700900998', externalAccountId: randomUUID(),
    label: 'WhatsApp', organizationId: f.organization.id, provider: 'whatsapp', status: 'active', teamId: f.team.id } })
  await assert.rejects(createOutreachBatch(f.prisma, f.scope, { ...input, endpointId: whatsapp.id },
    { status: 'draft' }), { code: 'OUTREACH_TEMPLATE_REQUIRED' })
  await assert.rejects(createOutreachBatch(f.prisma, f.scope, { ...input, body: 'Hi {{First Name}}',
    endpointId: f.sms.id }, { status: 'draft' }), { code: 'OUTREACH_MERGE_FIELD_INVALID' })
})

/** The model's translation, scripted: what matters here is that the fields survive it. */
const scripted = (answers: Record<string, string>): OutreachTranslatePort => async ({ targetLanguage }) =>
  ({ translatedText: answers[targetLanguage] ?? `[${targetLanguage}]` })

test('each language is rendered once from the contact’s language, with its fields intact', async (t) => {
  const f = await outreachFixture(t)
  for (const [address, language] of [['jana@example.test', 'cs'], ['kurt@example.test', 'de']] as const) {
    const contact = await f.prisma.commsContact.create({ data: { organizationId: f.organization.id, teamId: f.team.id,
      languagePolicy: { create: { languages: [language], preferredLanguage: language } } } })
    await f.prisma.commsContactIdentity.create({ data: { contactId: contact.id, firstSeenAt: new Date(),
      lastSeenAt: new Date(), organizationId: f.organization.id, provider: 'email', senderKey: address,
      teamId: f.team.id } })
  }
  // Slang and a misspelling in the source; the model is asked to keep it as written.
  const batch = await f.readyBatch({ audience: { kind: 'addresses', items: [
    { name: 'Jana', to: 'JANA@example.test' }, { name: 'Kurt', to: 'kurt@example.test' },
    { name: 'Sam', to: 'sam@example.test' },
  ] }, body: 'yo {{first_name}} ur table on sat is cancled, sry', endpointId: f.email.id,
  sourceLanguage: 'en', subject: 'Sat closure', translate: true })
  let calls = 0
  const translate: OutreachTranslatePort = async (input) => {
    calls += 1
    return scripted({ cs: input.sourceText.startsWith('yo') ? 'Ahoj {{first_name}}, tvůj stůl v sobotu je zrušený'
      : 'Sobota zavřeno', de: input.sourceText.startsWith('yo')
      ? 'Hallo {{first_name}}, dein Tisch am Samstag ist abgesagt' : 'Samstag geschlossen' })(input)
  }
  const rendered = await prepareOutreachRenderings(f.prisma, f.scope, batch.id, { translate })
  assert.deepEqual(rendered.renderings.map((row) => row.language).sort(), ['cs', 'de', 'en'])
  assert.equal(calls, 4, 'two languages, subject and body each; the source language is not translated')
  const again = await prepareOutreachRenderings(f.prisma, f.scope, batch.id, { translate })
  assert.equal(again.renderings.length, 3)
  assert.equal(calls, 4, 'a current rendering is never paid for twice')

  const preview = await outreachBatchPreview(f.prisma, f.scope, batch.id)
  const czech = preview.languages.find((entry) => entry.language === 'cs')
  assert.equal(czech?.sample?.body, 'Ahoj Jana, tvůj stůl v sobotu je zrušený')
  assert.equal(preview.languages.find((entry) => entry.language === 'en')?.sample?.body,
    'yo Sam ur table on sat is cancled, sry')
  const blocks = outreachBatchCardBlocks(preview, 'cs')
  for (const block of blocks) assert.ok(AgentCardBlockSchema.safeParse(block).success)
})

test('a translation that drops a field stores nothing', async (t) => {
  const f = await outreachFixture(t)
  const contact = await f.prisma.commsContact.create({ data: { organizationId: f.organization.id, teamId: f.team.id,
    languagePolicy: { languages: ['de'], preferredLanguage: 'de', updatedAt: new Date().toISOString() } } })
  await f.prisma.commsContactIdentity.create({ data: { contactId: contact.id, firstSeenAt: new Date(),
    lastSeenAt: new Date(), organizationId: f.organization.id, provider: 'sms', senderKey: '+4915100000001',
    teamId: f.team.id } })
  const batch = await f.readyBatch({ audience: { kind: 'addresses', items: [{ name: 'Kurt', to: '+4915100000001' }] },
    translate: true })
  await assert.rejects(prepareOutreachRenderings(f.prisma, f.scope, batch.id,
    { translate: scripted({ de: 'Hallo, der Raum ist geschlossen.' }) }), { code: 'OUTREACH_TRANSLATION_FIELDS_CHANGED' })
  assert.equal(((await f.prisma.outreachBatch.findUniqueOrThrow({ where: { id: batch.id }, select: { renderings: true } })).renderings as unknown[]).length, 0)
  await assert.rejects(prepareOutreachRenderings(f.prisma, f.scope, batch.id, {}),
    { code: 'OUTREACH_TRANSLATION_UNAVAILABLE' })
})

test('Send admits the batch once, as the person who read its audience, and starts it', async (t) => {
  const f = await outreachFixture(t)
  const batch = await f.readyBatch({ audience: { kind: 'addresses', items: [{ name: 'Eva', to: '+420601000010' }] } })
  await assert.rejects(admitOutreachBatch(f.prisma, f.scope, { actorContext: f.actorContext, batchId: batch.id },
    new Date(), { capture: f.capture }), { code: 'OUTREACH_RENDERING_STALE' })
  await prepareOutreachRenderings(f.prisma, f.scope, batch.id, {})
  const someoneElse = { ...f.scope, userId: randomUUID() }
  await assert.rejects(admitOutreachBatch(f.prisma, someoneElse, { actorContext: f.actorContext, batchId: batch.id },
    new Date(), { capture: f.capture }), { code: 'OUTREACH_AUDIENCE_NOT_READY' })
  const admitted = await admitOutreachBatch(f.prisma, f.scope, { actorContext: f.actorContext, batchId: batch.id,
    expectedRevision: batch.revision }, new Date(), { capture: f.capture })
  assert.equal(admitted.status, 'sending')
  assert.ok(admitted.currentAuthorityId)
  const job = await f.prisma.queueJob.findFirst({ where: { idempotencyKey: `outreach-send:${batch.id}` } })
  assert.deepEqual(job?.payload, { authorityEpochId: admitted.currentAuthorityId, batchId: batch.id })
  await assert.rejects(admitOutreachBatch(f.prisma, f.scope, { actorContext: f.actorContext, batchId: batch.id },
    new Date(), { capture: f.capture }), { code: 'OUTREACH_NOT_SENDABLE' })
  await assert.rejects(f.prisma.outreachSendAuthorityEpoch.update({ where: { id: admitted.currentAuthorityId! },
    data: { kind: 'resume' } }), /immutable/u)
})

test('editing a draft drops its audience and renderings; a stale revision is refused', async (t) => {
  const f = await outreachFixture(t)
  const batch = await f.readyBatch({ audience: { kind: 'addresses', items: [{ name: 'Eva', to: '+420601000011' }] } })
  await prepareOutreachRenderings(f.prisma, f.scope, batch.id, {})
  const edited = await updateOutreachBatch(f.prisma, f.scope, batch.id,
    { body: 'Hi {{first_name}}, we open again Monday.', expectedRevision: batch.revision })
  assert.equal(edited.revision, batch.revision + 1)
  assert.equal(edited.audienceState, 'none')
  assert.equal(edited.renderings.length, 0)
  await assert.rejects(updateOutreachBatch(f.prisma, f.scope, batch.id, { expectedRevision: batch.revision,
    name: 'Renamed' }), { code: 'OUTREACH_REVISION_CONFLICT' })
})
