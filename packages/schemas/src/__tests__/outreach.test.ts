import assert from 'node:assert/strict'
import test from 'node:test'

import { AGENT_CARD_MAX_BLOCKS, AgentCardBlockSchema } from '../agent-card.js'
import { APPROVAL_ACTIONS, APPROVAL_EFFECT_ACTIONS } from '../approval-records.js'
import { emptyOutreachSkipped, OUTREACH_PACING, OutreachBatchCreateSchema } from '../outreach.js'
import { outreachBatchCardBlocks, type OutreachBatchPreview } from '../outreach-card.js'
import {
  mergeOutreachText,
  normalizeOutreachTokens,
  outreachMalformedTokens,
  outreachMergeKeys,
  sameOutreachMergeKeys,
} from '../outreach-merge.js'
import { ClientsBatchProposeInputSchema, MessageTemplateVariantWriteSchema,
  outreachAudienceFromTool } from '../outreach-templates.js'
import { OUTREACH_CARD_WORDS, outreachOptOutLine } from '../outreach-words.js'

test('merge fields are found by their braces, in any language around them', () => {
  assert.deepEqual(outreachMergeKeys('Ahoj {{first_name}}, rezervace {{ booking }} je zrušená. {{first_name}}!'),
    ['first_name', 'booking'])
  assert.deepEqual(outreachMergeKeys('Hallo {{first_name}}, wir haben {KEY} geschlossen'), ['first_name'],
    'a signature’s single brace is not a field')
  assert.deepEqual(outreachMalformedTokens('yo {{First Name}} ur {{}} table {{slot}}'), ['{{First Name}}', '{{}}'])
  assert.ok(sameOutreachMergeKeys('Hi {{first_name}} at {{slot}}', 'Ahoj {{slot}}, {{first_name}}'))
  assert.equal(sameOutreachMergeKeys('Hi {{first_name}}', 'Hallo!'), false)
})

test('a field the rich email editor escaped is put back to its one spelling', () => {
  assert.equal(normalizeOutreachTokens('Hi {{first\\_name}}, **{{company\\_name}}** at {{ slot }}'),
    'Hi {{first_name}}, **{{company_name}}** at {{slot}}')
  assert.equal(normalizeOutreachTokens('yo {{First Name}} and 5 \\* 3'), 'yo {{First Name}} and 5 \\* 3')
})

test('a merge with every value fills each field; a blank one fails the message', () => {
  assert.deepEqual(mergeOutreachText('Hola {{first_name}}, tu mesa del {{slot}} está cancelada',
    { first_name: ' Lucía ', slot: 'sábado' }), { ok: true, text: 'Hola Lucía, tu mesa del sábado está cancelada' })
  assert.deepEqual(mergeOutreachText('Dear {{first_name}}', { first_name: '' }), { missing: ['first_name'], ok: false })
})

test('a batch is a template or a message, and a variant fits its channel', () => {
  const base = { audience: { items: [{ to: '+420601000001' }], kind: 'addresses' },
    endpointId: '6f0e7a43-7f6b-4f8a-9a52-61f7a4a2c9b1', name: 'Closure', purpose: 'service' }
  assert.ok(OutreachBatchCreateSchema.safeParse({ ...base, body: 'Hi' }).success)
  assert.equal(OutreachBatchCreateSchema.safeParse(base).success, false)
  assert.equal(OutreachBatchCreateSchema.safeParse({ ...base, body: 'Hi',
    templateId: '6f0e7a43-7f6b-4f8a-9a52-61f7a4a2c9b2' }).success, false)
  assert.equal(MessageTemplateVariantWriteSchema.safeParse({ body: 'x'.repeat(1601), channel: 'sms',
    language: 'cs' }).success, false)
  assert.equal(MessageTemplateVariantWriteSchema.safeParse({ body: 'Hi', channel: 'email', language: 'en' }).success,
    false, 'an email variant needs a subject')
  assert.equal(ClientsBatchProposeInputSchema.safeParse({ audience: { listId: base.endpointId }, body: 'Hi',
    name: 'x', purpose: 'marketing' }).success, true)
  assert.deepEqual(OUTREACH_PACING, { email: 20, sms: 20, whatsapp: 60 })
})

test('an agent’s record ids become references under the team’s CRM', () => {
  const authority = '6f0e7a43-7f6b-4f8a-9a52-61f7a4a2c9b3'
  assert.deepEqual(outreachAudienceFromTool({ recordIds: ['r1'] }, authority),
    { kind: 'records', refs: [{ authorityId: authority, providerRecordId: 'r1' }] })
  assert.equal(outreachAudienceFromTool({ recordIds: ['r1'] }, null), null)
})

test('a batch send is an approval with an effect', () => {
  assert.equal(APPROVAL_ACTIONS.clientsBatchSend, 'clients.batch.send')
  assert.ok(APPROVAL_EFFECT_ACTIONS.includes('clients.batch.send'))
})

test('the opt-out line follows the recipient’s language, the team’s own first', () => {
  assert.equal(outreachOptOutLine({}, 'cs'), 'Odhlášení: odpovězte STOP')
  assert.equal(outreachOptOutLine({ 'de-CH': 'STOP zum Abmelden' }, 'de-CH'), 'STOP zum Abmelden')
  assert.equal(outreachOptOutLine({}, 'pt-BR'), 'Reply STOP to opt out')
})

const preview = (languages: number): OutreachBatchPreview => ({
  batchId: '6f0e7a43-7f6b-4f8a-9a52-61f7a4a2c9b4', channel: 'sms',
  endpoint: { address: '+447700900100', label: 'Front desk' },
  estimate: { byCountry: [], credits: 12.4, currency: 'EUR', recipients: 40, segments: 62, translations: 2 },
  languages: Array.from({ length: languages }, (_, index) => ({ language: ['cs', 'de', 'en', 'fr', 'it', 'es', 'pl',
    'sk', 'hu', 'nl', 'pt', 'sv', 'da'][index]!, recipients: 20 - index,
  sample: { body: 'yo *Jana* ur [table] is cancled_ sry', subject: null } })),
  name: 'Saturday closure', purpose: 'marketing', recipients: 40,
  scheduledFor: null, skipped: { ...emptyOutreachSkipped(), optedOut: 3, tooRecent: 1 },
})

test('the card is the closed vocabulary, at most twelve blocks, in the approver’s language', () => {
  for (const ui of Object.keys(OUTREACH_CARD_WORDS) as Array<keyof typeof OUTREACH_CARD_WORDS>) {
    const blocks = outreachBatchCardBlocks(preview(3), ui)
    for (const block of blocks) assert.ok(AgentCardBlockSchema.safeParse(block).success, `${ui}: ${block.type}`)
  }
  const czech = outreachBatchCardBlocks(preview(3), 'cs')
  assert.equal(czech[0]?.type === 'fields' && czech[0].items[0]?.label, 'Kanál')
  assert.equal(czech[1]?.type === 'details' && czech[1].summary, 'Neodešle se (4)')
  const languageRow = czech[2]
  assert.ok(languageRow?.type === 'details' && languageRow.summary.startsWith('čeština'))
  assert.ok(languageRow?.type === 'details' && languageRow.blocks[0]?.type === 'text'
    && languageRow.blocks[0].markdown === 'yo \\*Jana\\* ur \\[table\\] is cancled\\_ sry',
  'a customer text is shown as written, never as markdown')
  const many = outreachBatchCardBlocks(preview(13), 'en-GB')
  assert.equal(many.length, AGENT_CARD_MAX_BLOCKS)
  assert.ok(many.some((block) => block.type === 'text' && block.markdown.endsWith('recipients.')))
  const plain = outreachBatchCardBlocks({ ...preview(1), skipped: emptyOutreachSkipped() }, 'de')
  assert.equal(plain.some((block) => block.type === 'details' && block.summary.startsWith('Nicht gesendet')), false,
    'nobody left out, no row for it')
})
