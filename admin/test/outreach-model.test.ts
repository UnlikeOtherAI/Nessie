import assert from 'node:assert/strict'
import test from 'node:test'

import type { TFunction } from 'i18next'
import {
  outreachBatchCardBlocks,
  type CommsEndpoint,
  type OutreachBatch,
  type OutreachBatchPreview,
  type OutreachBatchSummary,
  type OutreachRecipient,
} from '@nessie/schemas'

import { deliveryShare } from '../src/components/features/comms/delivery/DeliveryProgress.js'
import { messageProblem } from '../src/components/features/comms/outreach/MessageFields.js'
import {
  isCancellable,
  sendableEndpoints,
  statusSentence,
} from '../src/components/features/comms/outreach/outreach-model.js'
import { outreachBatchPath, outreachNewBatchForListPath } from '../src/facades/comms/outreach-paths.js'
import { recipientDestination } from '../src/components/features/comms/outreach/OutreachRecipientsTab.js'
import {
  batchPatch, draftMatches, draftOf, messagePatch, remainingEdits,
} from '../src/components/features/comms/outreach/useBatchDraft.js'
import { isCommsOutreachRowActive } from '../src/layouts/admin-shell/comms-menu.js'

// docs/standards/outreach.md and docs/plans/2026-11-03-outreach-batches-and-templates.md §12.

const ID = '40000000-0000-4000-8000-000000000001'
const counts = { failed: 0, pending: 0, recipients: 0, replied: 0, sent: 0, skipped: 0, unknown: 0 }
const summary = (patch: Partial<OutreachBatchSummary> = {}): OutreachBatchSummary => ({
  cancelRequested: false, channel: 'sms', completedAt: null, counts, createdAt: '2026-11-01T09:00:00.000Z',
  endpoint: { address: '+420777000111', id: '50000000-0000-4000-8000-000000000001', label: 'Shop line' },
  id: ID, name: 'Saturday closure', paused: null, proposedByAgentId: null, purpose: 'service', revision: 3,
  scheduledFor: null, sentAt: null, sourceLanguage: 'cs', status: 'draft', templateId: null, translate: false,
  updatedAt: '2026-11-02T09:00:00.000Z', ...patch,
})
const batch = (patch: Partial<OutreachBatch> = {}): OutreachBatch => ({
  ...summary(), approvalId: null, audience: { kind: 'list', listId: '60000000-0000-4000-8000-000000000001' },
  audienceProgress: { looked: 0, recipients: 0, skipped: { declined: 0, duplicate: 0, missingField: 0, noAddress: 0,
    noApprovedTemplate: 0, notConfirmed: 0, optedOut: 0, restricted: 0, suppressed: 0, tooRecent: 0 },
  state: 'none', total: 0 },
  body: 'Dobrý den {{first_name}}, v sobotu máme zavřeno.', estimate: null, fields: {}, renderings: [], subject: null,
  ...patch,
})

// A stand-in for the catalog: the key and what it was given, so the sentence chosen is what is asserted.
const t = ((key: string, values?: Record<string, unknown>) => `${key} ${JSON.stringify(values ?? {})}`) as unknown as
  TFunction<'commsOutreach'>

test('a batch says its state with its moment, and one going out how far it has got', () => {
  assert.match(statusSentence(summary(), t, 'en-GB'), /^status\.editedOn /)
  assert.match(statusSentence(summary({ status: 'proposed' }), t, 'en-GB'), /^status\.proposedSentence/)
  assert.match(statusSentence(summary({ scheduledFor: '2026-11-08T08:00:00.000Z', status: 'approved' }), t, 'en-GB'),
    /^status\.scheduledFor /)
  const going = summary({ counts: { ...counts, recipients: 1812, sent: 400 }, status: 'sending' })
  assert.equal(statusSentence(going, t, 'en-GB'), 'status.sentSoFar {"sent":"400","total":"1,812"}')
  assert.match(statusSentence(summary({ paused: { reason: 'credits', until: null }, status: 'paused' }), t, 'en-GB'),
    /^status\.pausedSentence/, 'a pause that waits for a person names no time')
  assert.match(statusSentence(summary({ paused: { reason: 'providerLimit', until: '2026-11-02T10:00:00.000Z' },
    status: 'paused' }), t, 'en-GB'), /^status\.pausedUntil /)
  assert.match(statusSentence(summary({ status: 'rejected' }), t, 'en-GB'), /^status\.rejectedSentence/)
  const stopped = summary({ counts: { ...counts, recipients: 40, sent: 12, skipped: 28 }, status: 'cancelled' })
  assert.equal(statusSentence(stopped, t, 'en-GB'),
    'status.cancelledSentence {} · status.sentSoFar {"sent":"12","total":"40"}', 'what had gone is still said')
  assert.equal(statusSentence(summary({ status: 'cancelled' }), t, 'en-GB'), 'status.cancelledSentence {}')
})

test('a send settles every way a message can end, and never more than everybody', () => {
  assert.equal(deliveryShare({ failed: 1, recipients: 10, sent: 5, skipped: 2, unknown: 2 }), 1)
  assert.equal(deliveryShare({ failed: 0, recipients: 4, sent: 1 }), 0.25)
  assert.equal(deliveryShare({ failed: 0, recipients: 0, sent: 0 }), 0, 'nobody yet is not a division by zero')
  assert.equal(deliveryShare({ failed: 3, recipients: 2, sent: 3 }), 1)
})

test('only connected SMS and email channels the reader may send on are offered', () => {
  const endpoint = (patch: Partial<CommsEndpoint>) => ({ canReply: true, provider: 'sms', status: 'active', ...patch }) as
    CommsEndpoint
  const offered = sendableEndpoints([
    endpoint({ id: 'sms' }), endpoint({ id: 'mail', provider: 'email' }), endpoint({ id: 'wa', provider: 'whatsapp' }),
    endpoint({ id: 'fb', provider: 'facebook' }), endpoint({ id: 'off', status: 'disconnected' }),
    endpoint({ canReply: false, id: 'readonly' }),
    // WhatsApp batches are not delivered, whichever kind of number it is.
    endpoint({ id: 'wa-meta', provider: 'whatsapp', whatsAppTemplateSender: false }),
    endpoint({ id: 'wa-template', provider: 'whatsapp', whatsAppTemplateSender: true }),
    endpoint({ id: 'mail-flag', provider: 'email', whatsAppTemplateSender: false }),
  ])
  assert.deepEqual(offered.map((row) => row.id), ['sms', 'mail', 'mail-flag'])
})

test('a message needs words, real fields and an email subject; WhatsApp needs a template', () => {
  const own = (body: string, subject = '') => ({ body, subject, templateId: null })
  // The rule is structural: braces and their spelling, never what the words say, in any language.
  for (const body of ['Dobrý den {{first_name}}, v sobotu máme zavřeno.', 'Hallo {{first_name}}, Samstag geschlossen!',
    'yo {{first_name}} were shut sat lol', 'Helo {{first_name}}, we are closd on saterday']) {
    assert.equal(messageProblem(own(body), 'sms'), null, body)
  }
  assert.equal(messageProblem(own('   '), 'sms'), 'body')
  assert.equal(messageProblem(own('Ahoj {{Křestní jméno}}'), 'sms'), 'braces')
  assert.equal(messageProblem(own('Hi {{ first_name }}'), 'sms'), null, 'spaces inside the braces are allowed')
  assert.equal(messageProblem(own('Hi {{first_name}}'), 'email'), 'subject')
  assert.equal(messageProblem(own('Hi {{first_name}}', 'Closed Saturday'), 'email'), null)
  assert.equal(messageProblem(own('Hi'), 'whatsapp'), 'template', 'WhatsApp sends an approved template only')
  assert.equal(messageProblem({ body: '', subject: '', templateId: ID }, 'whatsapp'), null)
})

test('a settled batch edit keeps newer typing and releases the fields held by the server', () => {
  const message = { body: 'Before', subject: 'Saturday', templateId: null }
  const newer = { ...message, body: 'After' }
  const current = { message: newer, translate: true }
  assert.deepEqual(remainingEdits(current, { message, translate: true }), { message: newer })
  assert.deepEqual(remainingEdits(current, current), {})
  assert.deepEqual(remainingEdits({}, current), {}, 'a successful retry reads the saved values from the batch')
  assert.deepEqual(batchPatch({ listId: 'regulars', message, scheduledFor: null }, true), {
    audience: { kind: 'list', listId: 'regulars' }, ...message, scheduledFor: null,
  })
  assert.deepEqual(batchPatch({ message: { ...message, templateId: 'weekly' } }, true), { templateId: 'weekly' })
})

test('the page holds the batch as the server does until a person edits it, and saves only what changed shape', () => {
  const stored = batch()
  const draft = draftOf(stored)
  assert.equal(draftMatches(draft, stored), true)
  assert.equal(draftMatches({ ...draft, translate: true }, stored), false)
  assert.equal(draftMatches({ ...draft, fields: { opening_time: '09:00' } }, stored), false,
    'Review waits for a batch value to save')
  const withFields = batch({ fields: { opening_time: '09:00', location: 'Praha' } })
  assert.equal(draftMatches({ ...draftOf(withFields), fields: { location: 'Praha', opening_time: '09:00' } },
    withFields), true, 'PostgreSQL object key ordering does not leave Review waiting')
  assert.equal(draftMatches({ ...draft, name: ' Saturday closure ' }, stored), true, 'outer spaces are not a change')
  assert.deepEqual(messagePatch({ body: 'Hi', subject: 'Ignored', templateId: null }, false),
    { body: 'Hi', subject: null, templateId: null }, 'only an email has a subject')
  assert.deepEqual(messagePatch({ body: 'Hi', subject: ' Closed ', templateId: null }, true),
    { body: 'Hi', subject: 'Closed', templateId: null })
  assert.deepEqual(messagePatch({ body: 'Hi', subject: '', templateId: ID }, true), { templateId: ID })
  const templated = draftOf(batch({ body: 'from the template', templateId: ID }))
  assert.equal(templated.message.body, '', 'a template batch has no words of its own to edit')
})

test('cancel is offered until a batch has finished, once', () => {
  assert.equal(isCancellable(summary()), true)
  assert.equal(isCancellable(summary({ status: 'sending' })), true)
  assert.equal(isCancellable(summary({ cancelRequested: true, status: 'sending' })), false)
  assert.equal(isCancellable(summary({ status: 'sent' })), false)
  assert.equal(isCancellable(summary({ status: 'rejected' })), false)
})

test('a recipient opens the conversation its message started, else their contact, else nowhere', () => {
  const row = (patch: Partial<OutreachRecipient>): OutreachRecipient => ({ address: '+420777000222', contactId: null,
    conversationId: null, failure: null, id: ID, language: 'cs', messageId: null, name: 'Jana', record: null,
    sentAt: null, skipReason: null, state: 'pending', ...patch })
  assert.equal(recipientDestination(row({ contactId: 'c1', conversationId: 'v1' })), '/comms/conversations/v1')
  assert.equal(recipientDestination(row({ contactId: 'c1' })), '/comms/customers/c1')
  assert.equal(recipientDestination(row({})), null)
})

test('the doorways address Outreach, and Batches stays current on every batch', () => {
  assert.equal(outreachBatchPath('a b'), '/comms/outreach/batches/a%20b')
  assert.equal(outreachNewBatchForListPath('l1'), '/comms/outreach?new=1&list=l1')
  assert.equal(isCommsOutreachRowActive('batches', '/comms/outreach', ''), true)
  assert.equal(isCommsOutreachRowActive('batches', '/comms/outreach', '?tab=nothing'), true)
  assert.equal(isCommsOutreachRowActive('batches', '/comms/outreach/batches/b1', ''), true)
  assert.equal(isCommsOutreachRowActive('batches', '/comms/newsletter', ''), false)
  assert.equal(isCommsOutreachRowActive('templates', '/comms/outreach', '?tab=templates'), true)
  assert.equal(isCommsOutreachRowActive('batches', '/comms/outreach', '?tab=templates'), false)
  assert.equal(isCommsOutreachRowActive('templates', '/comms/outreach/templates/t1', ''), true)
})

test('the review dialog draws the approval card, so every language reads as it will go out', () => {
  const preview: OutreachBatchPreview = {
    batchId: ID, channel: 'sms', endpoint: { address: '+420777000111', label: 'Shop line' }, estimate: null,
    languages: [
      { language: 'cs', recipients: 12, sample: { body: 'Dobrý den Jano, v sobotu máme zavřeno.', subject: null } },
      { language: 'de', recipients: 3, sample: { body: 'Hallo Jonas, Samstag geschlossen*', subject: null } },
    ],
    name: 'Saturday closure', purpose: 'service', recipients: 15, scheduledFor: null,
    skipped: { declined: 0, duplicate: 1, missingField: 0, noAddress: 2, noApprovedTemplate: 0, notConfirmed: 0,
      optedOut: 1, restricted: 0, suppressed: 0, tooRecent: 0 },
  }
  const blocks = outreachBatchCardBlocks(preview, 'cs')
  const languages = blocks.filter((block) => block.type === 'details').map((block) => block.type === 'details'
    ? block.summary : '')
  assert.ok(languages.some((summary) => summary.includes('12')), 'Czech, with how many get it')
  assert.ok(blocks.every((block) => block.type !== 'secret'), 'the card never asks for a secret')
})
