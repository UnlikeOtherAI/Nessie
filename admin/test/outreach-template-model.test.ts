import assert from 'node:assert/strict'
import test from 'node:test'

import type { MessageTemplate, MessageTemplateVariant } from '@nessie/schemas'
import { reviveReplyDraft } from '../src/components/features/comms/reply-draft-state.js'

import {
  contactLanguageOf,
  fillKnownFields,
  missingLanguages,
  unresolvedTemplateFields,
  outreachChannelOf,
  whatsAppTemplateSenders,
  variantCells,
  variantForConversation,
  variantGrid,
  whatsAppTemplateStanding,
} from '../src/components/features/comms/outreach-templates/template-model.js'

let serial = 0

test('restoring a draft retains unresolved fields from several inserted templates', () => {
  const keys = ['a', 'b', 'c'].flatMap((prefix) => Array.from({ length: 14 }, (_, index) => `bulk_${prefix}_${index}`))
  const body = keys.map((key) => `{{${key}}}`).join(' ')
  const restored = reviveReplyDraft(JSON.parse(JSON.stringify({ body, templateFields: keys,
    idempotencyKey: '30000000-0000-4000-8000-000000000001', submitted: null })))
  assert.ok(restored)
  assert.equal(unresolvedTemplateFields(restored.body, restored.templateFields).length, 42)
})

const variant = (input: Partial<MessageTemplateVariant> & Pick<MessageTemplateVariant, 'channel' | 'language'>):
MessageTemplateVariant => {
  serial += 1
  return {
    approvalState: input.channel === 'whatsapp' ? 'draft' : 'not_required',
    body: `Body ${serial}`,
    decidedAt: null,
    id: `00000000-0000-4000-8000-${String(serial).padStart(12, '0')}`,
    parameterOrder: [],
    providerCategory: null,
    providerTemplateId: null,
    rejectionReason: null,
    revision: 1,
    subject: input.channel === 'email' ? 'Subject' : null,
    submittedAt: null,
    updatedAt: '2026-11-03T10:00:00.000Z',
    ...input,
  }
}

const template = (variants: MessageTemplateVariant[], defaultLanguage = 'cs'): MessageTemplate => ({
  archivedAt: null,
  createdAt: '2026-11-03T10:00:00.000Z',
  defaultLanguage,
  id: '11111111-1111-4111-8111-111111111111',
  mergeFields: [],
  name: 'Saturday closure',
  purpose: 'service',
  updatedAt: '2026-11-03T10:00:00.000Z',
  variants,
})

test('the grid shows each channel × language once, at its newest revision, with the approved one still sending', () => {
  const approved = variant({ approvalState: 'approved', channel: 'whatsapp', language: 'cs', revision: 1 })
  const edit = variant({ approvalState: 'submitted', channel: 'whatsapp', language: 'cs', revision: 2 })
  const sms = variant({ channel: 'sms', language: 'de' })
  const grid = variantGrid(template([approved, sms, edit]))
  assert.deepEqual(grid.map((row) => row.channel), ['sms', 'email', 'whatsapp'])
  assert.deepEqual(grid[2]!.cells, [{ channel: 'whatsapp', current: edit, language: 'cs', sending: approved }])
  assert.equal(grid[0]!.cells[0]!.sending, null)
  // Once the successor is approved, nothing older is said to be sending.
  const next = { ...edit, approvalState: 'approved' as const }
  assert.equal(variantCells(template([approved, next]))[0]!.sending, null)
  assert.deepEqual(missingLanguages(variantCells(template([approved, sms])), 'whatsapp', ['cs', 'de', 'sk']), ['de', 'sk'])
})

test('Insert template picks the conversation’s channel in the contact’s language', () => {
  const cs = variant({ body: 'Dobrý den {{first_name}}, v sobotu máme zavřeno.', channel: 'sms', language: 'cs' })
  const de = variant({ body: 'Hallo {{first_name}}, am Samstag geschlossen.', channel: 'sms', language: 'de' })
  const enGb = variant({ body: 'yo {{first_name}} were closd sat, soz', channel: 'sms', language: 'en-GB' })
  const mail = variant({ body: 'Vážený {{name}}, …', channel: 'email', language: 'cs' })
  const wa = variant({ channel: 'whatsapp', language: 'de', revision: 1 })
  const waEdit = variant({ channel: 'whatsapp', language: 'de', revision: 2 })
  const t = template([cs, de, enGb, mail, wa, waEdit])
  assert.equal(variantForConversation(t, 'sms', 'de')?.id, de.id)
  assert.equal(variantForConversation(t, 'sms', 'DE')?.id, de.id)
  // The same base language: an Austrian contact reads the German wording.
  assert.equal(variantForConversation(t, 'sms', 'de-AT')?.id, de.id)
  assert.equal(variantForConversation(t, 'sms', 'en-US')?.id, enGb.id)
  // A language the template has no wording in falls back to the template's own.
  assert.equal(variantForConversation(t, 'sms', 'pl')?.id, cs.id)
  assert.equal(variantForConversation(t, 'sms', null)?.id, cs.id)
  // Never another channel's text: email has Czech only, and WhatsApp offers its newest wording.
  assert.equal(variantForConversation(t, 'email', 'de')?.id, mail.id)
  assert.equal(variantForConversation(t, 'whatsapp', 'de')?.id, waEdit.id)
  assert.equal(variantForConversation(template([de], 'de'), 'email', 'de'), null)
})

test('the contact’s language is the one they prefer, else the first they speak', () => {
  assert.equal(contactLanguageOf({ languages: ['de', 'cs'], preferredLanguage: 'cs' }), 'cs')
  assert.equal(contactLanguageOf({ languages: ['de', 'cs'], preferredLanguage: null }), 'de')
  assert.equal(contactLanguageOf(null), null)
})

test('only SMS, email and WhatsApp conversations have templates', () => {
  assert.equal(outreachChannelOf('sms'), 'sms')
  assert.equal(outreachChannelOf('whatsapp'), 'whatsapp')
  for (const provider of ['facebook', 'instagram', 'web', '', null, undefined]) {
    assert.equal(outreachChannelOf(provider), null)
  }
})

test('the name fields are filled from the person’s name; every other field waits for the person', () => {
  assert.equal(fillKnownFields('Dobrý den {{first_name}}, v {{date}} máme zavřeno.', 'Jana Nováková'),
    'Dobrý den Jana, v {{date}} máme zavřeno.')
  assert.equal(fillKnownFields('Hallo {{ name }}!', 'Jürgen Müller'), 'Hallo Jürgen Müller!')
  assert.equal(fillKnownFields('hey {{first_name}} u still comin?', null), 'hey {{first_name}} u still comin?')
  assert.equal(fillKnownFields('hey {{first_name}}', '   '), 'hey {{first_name}}')
})

test('a WhatsApp channel counts templates with approved wording and wordings still waiting', () => {
  const standing = whatsAppTemplateStanding([
    template([variant({ approvalState: 'approved', channel: 'whatsapp', language: 'cs' }),
      variant({ approvalState: 'submitted', channel: 'whatsapp', language: 'cs', revision: 2 }),
      variant({ approvalState: 'submitted', channel: 'whatsapp', language: 'de' })]),
    template([variant({ approvalState: 'approved', channel: 'whatsapp', language: 'de' })]),
    template([variant({ approvalState: 'rejected', channel: 'whatsapp', language: 'de' }),
      variant({ channel: 'sms', language: 'de' })]),
    { ...template([variant({ approvalState: 'approved', channel: 'whatsapp', language: 'cs' })]),
      archivedAt: '2026-11-01T00:00:00.000Z' },
  ])
  assert.deepEqual(standing, { approved: 2, waiting: 2 })
})

test('only the inserted template’s unresolved structural fields prevent sending', () => {
  assert.deepEqual(unresolvedTemplateFields('Ahoj {{reference}}', ['reference']), ['reference'])
  assert.deepEqual(unresolvedTemplateFields('Hallo {{ reference }}', ['reference']), ['reference'])
  assert.deepEqual(unresolvedTemplateFields('Ciao ABC123', ['reference']), [])
  assert.deepEqual(unresolvedTemplateFields('Quoted {{reference}} in an ordinary reply'), [])
})

test('Submit for approval is offered only where the server says it will take it', () => {
  // A team sender on a deployment without template approval still looks like one; the server's answer decides.
  const unable = { canSubmitWhatsAppTemplate: false, provider: 'whatsapp' as const, status: 'active' as const,
    whatsAppTemplateSender: true }
  const unsaid = { provider: 'whatsapp' as const, status: 'active' as const, whatsAppTemplateSender: true }
  assert.deepEqual(whatsAppTemplateSenders([unable, unsaid]), [])
  assert.equal(whatsAppTemplateSenders([{ ...unable, canSubmitWhatsAppTemplate: true }]).length, 1)
})
