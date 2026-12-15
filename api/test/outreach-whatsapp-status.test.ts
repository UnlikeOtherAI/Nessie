import assert from 'node:assert/strict'
import test from 'node:test'

import { OUTREACH_APPROVAL_STATES, type OutreachApprovalState } from '@nessie/schemas'

import { readWhatsAppTemplateConfig } from '../src/services/comms/whatsapp-templates/client.js'
import {
  approvalStateForProvider,
  nextApprovalState,
  parseProviderTemplateRef,
  providerTemplateRef,
  whatsAppTemplateEvents,
} from '../src/services/comms/whatsapp-templates/status.js'
import { whatsAppTemplateDefinition, whatsAppTemplateName } from '../src/services/comms/whatsapp-templates/submit.js'

/** An AWS End User Messaging Social event as SNS carries it: Meta's entry, as a string, inside the message. */
const awsEvent = (changes: unknown[]) => JSON.stringify({
  aws_account_id: '123456789012',
  context: { MetaWabaIds: [{ arn: 'arn:aws:social-messaging:eu-west-1:123456789012:waba/abc', wabaId: '1029' }] },
  message_timestamp: '2026-11-03T10:00:00Z',
  whatsAppWebhookEntry: JSON.stringify({ changes, id: '1029' }),
})

const statusChange = (event: string, id: string | number = 987654321, reason = 'NONE') => ({
  field: 'message_template_status_update',
  value: { event, message_template_id: id, message_template_language: 'cs', message_template_name: 'nessie_x', reason },
})

test('the provider’s words map to a standing; a word the table does not know changes nothing', () => {
  assert.equal(approvalStateForProvider('APPROVED'), 'approved')
  assert.equal(approvalStateForProvider('reinstated'), 'approved')
  assert.equal(approvalStateForProvider('REJECTED'), 'rejected')
  assert.equal(approvalStateForProvider('PENDING'), 'submitted')
  assert.equal(approvalStateForProvider('PAUSED'), 'paused')
  assert.equal(approvalStateForProvider('DISABLED'), 'disabled')
  assert.equal(approvalStateForProvider('PENDING_DELETION'), 'disabled')
  // A quality warning is news about the template, not a decision on it.
  assert.equal(approvalStateForProvider('FLAGGED'), null)
  assert.equal(approvalStateForProvider('LIMIT_EXCEEDED'), null)
})

test('the state machine: what was never submitted never moves, and disabled is the end', () => {
  const every = OUTREACH_APPROVAL_STATES
  for (const incoming of every) {
    assert.equal(nextApprovalState('draft', incoming), null, `draft ← ${incoming}`)
    assert.equal(nextApprovalState('not_required', incoming), null, `not_required ← ${incoming}`)
    assert.equal(nextApprovalState('disabled', incoming), null, `disabled ← ${incoming}`)
  }
  const moves: Array<[OutreachApprovalState, OutreachApprovalState, OutreachApprovalState | null]> = [
    ['submitted', 'approved', 'approved'],
    ['submitted', 'rejected', 'rejected'],
    ['submitted', 'submitted', null],
    ['approved', 'paused', 'paused'],
    ['approved', 'approved', null],
    // A late PENDING after the decision does not undo it.
    ['approved', 'submitted', null],
    ['paused', 'approved', 'approved'],
    ['paused', 'rejected', null],
    // An appeal goes back under review and may end approved.
    ['rejected', 'submitted', 'submitted'],
    ['rejected', 'approved', 'approved'],
    ['approved', 'disabled', 'disabled'],
  ]
  for (const [current, incoming, expected] of moves) {
    assert.equal(nextApprovalState(current, incoming), expected, `${current} ← ${incoming}`)
  }
})

test('an event carries every template decision in it and nothing else', () => {
  const events = whatsAppTemplateEvents(awsEvent([
    statusChange('APPROVED', 111),
    statusChange('REJECTED', '222', 'INVALID_FORMAT'),
    statusChange('FLAGGED', 333),
    { field: 'messages', value: { messages: [{ text: { body: 'Ahoj, máte otevřeno?' } }] } },
    { field: 'message_template_quality_update', value: { message_template_id: 111 } },
  ]))
  assert.deepEqual(events, [
    { reason: null, state: 'approved', templateId: '111' },
    { reason: 'INVALID_FORMAT', state: 'rejected', templateId: '222' },
  ])
})

test('a message that is not a provider event yields nothing rather than throwing', () => {
  for (const message of ['', 'not json', '{}', JSON.stringify({ whatsAppWebhookEntry: '{broken' }),
    JSON.stringify({ whatsAppWebhookEntry: { changes: 'nope' } })]) {
    assert.deepEqual(whatsAppTemplateEvents(message), [])
  }
  // Meta's entry may also arrive already parsed.
  assert.equal(whatsAppTemplateEvents(JSON.stringify({
    whatsAppWebhookEntry: { changes: [statusChange('PAUSED', 9)], id: '1' } }))[0]?.state, 'paused')
})

test('a provider reference keeps the account and the template id apart', () => {
  const ref = providerTemplateRef('waba-0123abcd', '987654321')
  assert.deepEqual(parseProviderTemplateRef(ref), { accountId: 'waba-0123abcd', templateId: '987654321' })
  assert.equal(parseProviderTemplateRef('no-separator'), null)
  assert.equal(parseProviderTemplateRef('waba-1/'), null)
})

test('named fields become positional in the order they first appear, in any language', () => {
  const fields = [
    { key: 'first_name', label: 'Jana', source: 'contact:first_name' as const },
    { key: 'date', label: '14. listopadu', source: 'custom' as const },
  ]
  const id = '2f8b3a38-4e3c-4b1e-9d0f-6a7c1f0e2b11'
  const cases: Array<{ body: string; language: string; text: string; order: string[]; code: string }> = [
    { body: 'Dobrý den {{first_name}}, v sobotu {{date}} máme zavřeno. Díky, {{first_name}}!', code: 'cs',
      language: 'cs', order: ['first_name', 'date'], text: 'Dobrý den {{1}}, v sobotu {{2}} máme zavřeno. Díky, {{1}}!' },
    { body: 'Hallo {{ first_name }}, am {{date}} bleibt der Raum geschlossen.', code: 'de', language: 'de',
      order: ['first_name', 'date'], text: 'Hallo {{1}}, am {{2}} bleibt der Raum geschlossen.' },
    { body: 'yo {{first_name}} gonna b closed {{date}} lol, soz', code: 'en_GB', language: 'en-GB',
      order: ['first_name', 'date'], text: 'yo {{1}} gonna b closed {{2}} lol, soz' },
    { body: 'Hi there, the rom is clossed on {{date}} — sory {{first_name}}', code: 'en_US', language: 'en-us',
      order: ['date', 'first_name'], text: 'Hi there, the rom is clossed on {{1}} — sory {{2}}' },
  ]
  for (const item of cases) {
    const { definition, parameterOrder } = whatsAppTemplateDefinition({ body: item.body, id, language: item.language },
      fields, 'utility')
    assert.deepEqual(parameterOrder, item.order)
    assert.equal(definition.components[0]?.text, item.text)
    assert.equal(definition.language, item.code)
    assert.equal(definition.category, 'UTILITY')
    assert.equal(definition.name, whatsAppTemplateName(id))
    assert.deepEqual(definition.components[0]?.example?.body_text[0],
      item.order.map((key) => fields.find((field) => field.key === key)!.label))
  }
  assert.match(whatsAppTemplateName(id), /^[a-z0-9_]+$/u)
  const plain = whatsAppTemplateDefinition({ body: 'Thanks for visiting!', id, language: 'en' }, [], 'marketing')
  assert.deepEqual(plain.parameterOrder, [])
  assert.equal(plain.definition.components[0]?.example, undefined)
})

test('the deployment’s configuration is all or nothing, and names what is missing', () => {
  assert.deepEqual(readWhatsAppTemplateConfig({}), { status: 'off' })
  assert.deepEqual(readWhatsAppTemplateConfig({ NESSIE_WHATSAPP_AWS_REGION: 'eu-west-1' }),
    { missing: ['NESSIE_WHATSAPP_SNS_TOPIC_ARN'], status: 'partial' })
  assert.deepEqual(readWhatsAppTemplateConfig({ NESSIE_WHATSAPP_AWS_ACCESS_KEY_ID: 'AKIA',
    NESSIE_WHATSAPP_AWS_REGION: 'eu-west-1', NESSIE_WHATSAPP_SNS_TOPIC_ARN: 'arn:aws:sns:eu-west-1:1:wa' }),
  { missing: ['NESSIE_WHATSAPP_AWS_SECRET_ACCESS_KEY'], status: 'partial' })
  assert.deepEqual(readWhatsAppTemplateConfig({ NESSIE_WHATSAPP_AWS_REGION: 'eu-west-1',
    NESSIE_WHATSAPP_SNS_TOPIC_ARN: 'arn:aws:sns:eu-west-1:1:wa' }),
  { config: { region: 'eu-west-1', topicArn: 'arn:aws:sns:eu-west-1:1:wa' }, status: 'configured' })
})
