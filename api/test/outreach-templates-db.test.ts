import assert from 'node:assert/strict'
import test from 'node:test'

import { MessageTemplateSchema, type MessageTemplate } from '@nessie/schemas'

import { outreachWorld, ROOT, type OutreachWorld } from './outreach-fixture.js'

/**
 * A team's message templates through their routes (docs/standards/outreach.md
 * → "Templates"): who writes them, the fields a wording may name, a WhatsApp
 * wording's revisions after submission, Translate variant, and a template
 * batch rendered with the CRM's own values.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const COMPANY = [{ key: 'company', label: 'Firma', source: 'crm:company' }]

const created = async (f: OutreachWorld, input: Record<string, unknown> = {}): Promise<MessageTemplate> => {
  const response = await f.send('POST', `${ROOT}/templates`, { defaultLanguage: 'cs', mergeFields: COMPANY,
    name: 'Sobota zavřeno', purpose: 'service', variants: [
      { body: 'Ahoj {{first_name}}, {{company}} má v sobotu zavřeno.', channel: 'sms', language: 'cs' },
      { body: 'Ahoj {{first_name}}, v sobotu máme zavřeno.', channel: 'whatsapp', language: 'cs' },
    ], ...input })
  if (response.statusCode !== 201) throw new Error(`template not created: ${response.body}`)
  return MessageTemplateSchema.parse(response.json().data.template)
}

const variants = (template: MessageTemplate, channel: string) => template.variants
  .filter((variant) => variant.channel === channel)
  .map((variant) => [variant.language, variant.revision, variant.approvalState, variant.body])

dbTest('templates are the team\'s: managers write them, every member reads them, other teams see nothing', async (t) => {
  const f = await outreachWorld(t)
  const template = await created(f)
  assert.deepEqual(variants(template, 'whatsapp'), [['cs', 1, 'draft', 'Ahoj {{first_name}}, v sobotu máme zavřeno.']])
  assert.deepEqual(variants(template, 'sms')[0]?.slice(0, 3), ['cs', 1, 'not_required'])

  const refused = async (input: Record<string, unknown>) => {
    const response = await f.send('POST', `${ROOT}/templates`, { defaultLanguage: 'cs', name: 'Another',
      purpose: 'marketing', ...input })
    return [response.statusCode, response.json().error?.code, response.json().error?.details]
  }
  assert.deepEqual(await refused({ name: '  sobota ZAVŘENO ' }), [409, 'OUTREACH_TEMPLATE_NAME_TAKEN', undefined])
  assert.deepEqual(await refused({ variants: [{ body: 'Sleva {{discount}} %', channel: 'sms', language: 'cs' }] }),
    [400, 'OUTREACH_MERGE_FIELD_INVALID', { malformed: [], undeclared: ['discount'] }])

  f.as(f.seed.responder.id)
  assert.deepEqual((await f.get(`${ROOT}/templates`)).json().data.templates.map((row: MessageTemplate) => row.id),
    [template.id])
  assert.deepEqual(await refused({}), [403, 'FORBIDDEN', undefined])
  const whatsappOnly = (await f.get(`${ROOT}/templates?channel=whatsapp`)).json().data.templates[0] as MessageTemplate
  assert.deepEqual(whatsappOnly.variants.map((variant) => variant.channel), ['whatsapp'])

  f.as(f.seed.outsider.id)
  const hidden = await f.get(`${ROOT}/templates/${template.id}`)
  assert.deepEqual([hidden.statusCode, hidden.json().error.code], [404, 'OUTREACH_TEMPLATE_NOT_FOUND'])
  assert.deepEqual((await f.get(`${ROOT}/templates`)).json().data.templates, [])

  f.as(f.seed.manager.id)
  const archived = await f.send('PATCH', `${ROOT}/templates/${template.id}`, { archived: true })
  assert.ok(archived.json().data.template.archivedAt)
  assert.deepEqual((await f.get(`${ROOT}/templates`)).json().data.templates, [])
  assert.equal((await f.get(`${ROOT}/templates?includeArchived=true`)).json().data.templates.length, 1)
})

dbTest('a submitted WhatsApp wording keeps sending while its edit is a new draft', async (t) => {
  const f = await outreachWorld(t)
  const template = await created(f)
  const whatsapp = template.variants.find((variant) => variant.channel === 'whatsapp')!
  const currentTpl = await f.prisma.messageTemplate.findUniqueOrThrow({ where: { id: template.id }, select: { variants: true } })
  const currentVariants = Array.isArray(currentTpl.variants) ? (currentTpl.variants as Array<Record<string, unknown>>) : []
  await f.prisma.messageTemplate.update({
    where: { id: template.id },
    data: {
      variants: currentVariants.map((v) => v.id === whatsapp.id
        ? { ...v, approvalState: 'approved', providerTemplateId: 'sobota_zavreno_cs', submittedAt: new Date().toISOString() }
        : v) as never,
    },
  })
  const put = async (input: Record<string, unknown>) => MessageTemplateSchema.parse((await f.send('PUT',
    `${ROOT}/templates/${template.id}/variants`, input)).json().data.template)
  const edited = await put({ body: 'Čau {{first_name}}, sobota zavřeno, sry 🙏', channel: 'whatsapp', language: 'cs' })
  assert.deepEqual(variants(edited, 'whatsapp'), [
    ['cs', 2, 'draft', 'Čau {{first_name}}, sobota zavřeno, sry 🙏'],
    ['cs', 1, 'approved', 'Ahoj {{first_name}}, v sobotu máme zavřeno.'],
  ])
  // Until it is submitted, the draft is edited in place.
  const again = await put({ body: 'Čau {{first_name}}, v sobotu máme zavříno.', channel: 'whatsapp', language: 'cs' })
  assert.deepEqual(variants(again, 'whatsapp').map((row) => row.slice(0, 3)), [['cs', 2, 'draft'], ['cs', 1, 'approved']])
  // An SMS wording has no provider approval: it is always edited in place.
  const sms = await put({ body: 'Hej {{first_name}}, {{company}} zavřeno v sobotu', channel: 'sms', language: 'cs' })
  assert.deepEqual(variants(sms, 'sms').map((row) => row.slice(0, 2)), [['cs', 1]])
  const savedTpl1 = await f.prisma.messageTemplate.findUniqueOrThrow({ where: { id: template.id }, select: { variants: true } })
  assert.equal(Array.isArray(savedTpl1.variants) ? savedTpl1.variants.length : 0, 3)
  // Its fields cannot be taken away while a wording names them.
  const narrowed = await f.send('PATCH', `${ROOT}/templates/${template.id}`, { mergeFields: [] })
  assert.deepEqual([narrowed.statusCode, narrowed.json().error.code], [400, 'OUTREACH_MERGE_FIELD_INVALID'])
})

dbTest('Translate variant writes another language from the template\'s own, fields kept', async (t) => {
  const f = await outreachWorld(t)
  const template = await created(f)
  const translate = (language: string) => f.send('POST', `${ROOT}/templates/${template.id}/variants/translate`,
    { channel: 'sms', language })
  const german = MessageTemplateSchema.parse((await translate('de')).json().data.template)
  assert.deepEqual(variants(german, 'sms').map((row) => [row[0], row[3]]), [
    ['cs', 'Ahoj {{first_name}}, {{company}} má v sobotu zavřeno.'],
    ['de', '[de] Ahoj {{first_name}}, {{company}} má v sobotu zavřeno.'],
  ])
  assert.deepEqual(f.translations.map((call) => call.targetLanguage), ['de'])

  // A translation that drops a field is refused, and nothing is saved.
  f.world.translator = async () => ({ translatedText: 'Hallo, Samstag zu.' })
  const dropped = await translate('pl')
  assert.deepEqual([dropped.statusCode, dropped.json().error.code], [502, 'OUTREACH_TRANSLATION_FIELDS_CHANGED'])
  f.world.translator = null
  const off = await translate('sk')
  assert.deepEqual([off.statusCode, off.json().error.code], [409, 'OUTREACH_TRANSLATION_UNAVAILABLE'])
  const savedTpl2 = await f.prisma.messageTemplate.findUniqueOrThrow({ where: { id: template.id }, select: { variants: true } })
  const smsVariants = (Array.isArray(savedTpl2.variants) ? savedTpl2.variants : [])
    .filter((v) => (v as { channel?: string }).channel === 'sms')
  assert.equal(smsVariants.length, 2)
})

dbTest('a template batch is rendered with the CRM\'s values and priced per text', async (t) => {
  const f = await outreachWorld(t)
  const template = await created(f)
  f.person('r1', 'Jana Nováková', { company: 'Hospoda U Lípy', phones: ['+420777123456'] })
  f.person('r2', 'Marek Horák', { phones: ['+420777654321'] })
  const batch = await f.create({ audience: { kind: 'records', refs: ['r1', 'r2'].map((providerRecordId) =>
    ({ authorityId: f.authority.id, providerRecordId })) }, endpointId: f.sms.id, templateId: template.id })
  assert.equal(batch.sourceLanguage, 'cs')
  const review = (await f.review(batch.id)).at(-1)!
  // Marek's record has no company: he is left out rather than sent "Ahoj Marek,  má v sobotu zavřeno."
  assert.equal(review.preview?.recipients, 1)
  assert.equal(review.preview?.skipped.missingField, 1)
  assert.deepEqual(review.preview?.languages, [{ language: 'cs', recipients: 1,
    sample: { body: 'Ahoj Jana, Hospoda U Lípy má v sobotu zavřeno.', subject: null } }])
  assert.equal(review.preview?.estimate?.credits, 0.5)
})
