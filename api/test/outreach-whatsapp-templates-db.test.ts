import assert from 'node:assert/strict'
import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { MessageTemplateVariantResponseSchema } from '@nessie/schemas'
import { outreachTemplateVariants } from '@nessie/team-admin'

import { registerOutreachWhatsAppTemplateRoutes, WHATSAPP_EVENTS_PATH } from
  '../src/routes/comms/outreach-templates-whatsapp.js'
import type { RouteDeps } from '../src/routes/types.js'
import type { WhatsAppTemplateClient, WhatsAppTemplateDefinition } from
  '../src/services/comms/whatsapp-templates/client.js'
import { pollWhatsAppTemplates } from '../src/services/comms/whatsapp-templates/standing.js'
import { actorFor, ORIGIN, seedContacts } from './comms-contacts-fixture.js'

/**
 * WhatsApp template approval against real Postgres (docs/standards/outreach.md
 * → "WhatsApp approval"): Submit for approval through a provider that is a
 * stub here, the provider's signed status events moving a variant through
 * its states, the poll, and an edit after submission leaving the approved
 * wording sending until its successor is approved. Nothing leaves the process.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const TOPIC = 'arn:aws:sns:eu-west-1:123456789012:nessie-whatsapp'
const CERT_URL = 'https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-whatsapp.pem'
const ACCOUNT = 'waba-0123456789abcdef'
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const certificate = keys.publicKey.export({ format: 'pem', type: 'spki' }).toString()

/** One SNS notification as Amazon signs it, carrying Meta's template status changes. */
const snsDelivery = (changes: Array<{ event: string; id: string; reason?: string }>, topic = TOPIC) => {
  const envelope = {
    Message: JSON.stringify({ whatsAppWebhookEntry: JSON.stringify({ id: '1029', changes: changes.map((change) => ({
      field: 'message_template_status_update',
      value: { event: change.event, message_template_id: Number(change.id), reason: change.reason ?? 'NONE' },
    })) }) }),
    MessageId: randomUUID(),
    Signature: '',
    SignatureVersion: '2',
    SigningCertURL: CERT_URL,
    Timestamp: new Date().toISOString(),
    TopicArn: topic,
    Type: 'Notification',
  }
  const canonical = ['Message', envelope.Message, 'MessageId', envelope.MessageId, 'Timestamp', envelope.Timestamp,
    'TopicArn', envelope.TopicArn, 'Type', envelope.Type].join('\n') + '\n'
  const signer = createSign('RSA-SHA256')
  signer.update(canonical, 'utf8')
  envelope.Signature = signer.sign(keys.privateKey, 'base64')
  return JSON.stringify(envelope)
}

/** The provider, answering from memory: what it was given, and what it says when asked. */
const stubProvider = () => {
  // Meta's ids are global: each world's start somewhere of its own, so no two suites' variants share one.
  const base = 100_000_000 + Math.floor(Math.random() * 800_000_000)
  let next = base
  const state = {
    created: [] as Array<{ accountId: string; definition: WhatsAppTemplateDefinition }>,
    accountsAsked: [] as string[],
    read: [] as string[],
    standing: new Map<string, string>(),
    refuseCreate: false,
    createStatus: 'PENDING' as string | null,
  }
  const client: WhatsAppTemplateClient = {
    accountFor: async (phoneNumberId) => { state.accountsAsked.push(phoneNumberId); return ACCOUNT },
    confirmSubscription: async () => undefined,
    create: async (input) => {
      if (state.refuseCreate) throw new Error('ValidationException')
      state.created.push(input)
      next += 1
      return { status: state.createStatus, templateId: String(next) }
    },
    read: async ({ templateId }) => {
      state.read.push(templateId)
      const status = state.standing.get(templateId)
      if (!status) throw new Error('Not this suite’s template')
      return { reason: status === 'REJECTED' ? 'INCORRECT_CATEGORY' : null, status }
    },
  }
  return { client, id: (n: number) => String(base + n), state }
}

const world = async (t: test.TestContext, options: { runtime?: boolean } = {}) => {
  const prisma = new PrismaClient()
  const seed = await seedContacts(prisma)
  await prisma.commsEndpoint.update({ where: { id: seed.endpoints.chat.id }, data: { status: 'active' } })
  const provider = stubProvider()
  const app = Fastify()
  let current = actorFor(seed.organizationId, seed.manager.id)
  const deps = {
    prisma,
    requireActorContext: () => current,
    requireUserActor: () => true,
    parseHeaderValue: (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value),
    isJsonContentType: (request: { headers: Record<string, unknown> }) =>
      /^application\/json/i.test(String(request.headers['content-type'] ?? '')),
    allowedCorsOrigins: new Set([ORIGIN]),
    config: { mode: 'local' },
  } as unknown as RouteDeps
  registerOutreachWhatsAppTemplateRoutes(app, deps,
    options.runtime === false ? null : { client: provider.client, topicArn: TOPIC },
    { fetchCertificate: async () => ({ ok: true, text: async () => certificate }), poll: false })
  const template = await prisma.messageTemplate.create({ data: {
    defaultLanguage: 'cs', mergeFields: [{ key: 'first_name', label: 'Jana', source: 'contact:first_name' },
      { key: 'date', label: 'sobota 14.', source: 'custom' }],
    name: 'Zavřeno', nameKey: `zavřeno ${randomUUID()}`, organizationId: seed.organizationId, purpose: 'service',
    teamId: seed.teamA,
  } })
  t.after(async () => {
    await app.close()
    await seed.cleanup()
    await prisma.$disconnect()
  })
  const variant = async (data: Record<string, unknown> = {}) => {
    const id = typeof data.id === 'string' ? data.id : randomUUID()
    const now = new Date().toISOString()
    const next = {
      id,
      templateId: template.id,
      channel: 'whatsapp',
      language: 'cs',
      revision: 1,
      body: 'Dobrý den {{first_name}}, v {{date}} máme zavřeno. Omlouváme se!',
      subject: null,
      approvalState: 'draft',
      providerTemplateId: null,
      providerCategory: null,
      providerStatusNote: null,
      providerCheckedAt: null,
      submittedAt: null,
      parameterOrder: [],
      createdAt: now,
      updatedAt: now,
      ...data,
    }
    const cur = await prisma.messageTemplate.findUniqueOrThrow({ where: { id: template.id }, select: { variants: true } })
    const list = Array.isArray(cur.variants) ? (cur.variants as Array<Record<string, unknown>>) : []
    await prisma.messageTemplate.update({ where: { id: template.id }, data: { variants: [...list, next] as never } })
    return next
  }
  const submit = (variantId: string, body: unknown = { category: 'utility' }, templateId = template.id) =>
    app.inject({ headers: { origin: ORIGIN }, method: 'POST', payload: body as object,
      url: `/api/comms/outreach/templates/${templateId}/variants/${variantId}/submit` })
  const deliver = (raw: string) => app.inject({ headers: { 'content-type': 'text/plain; charset=UTF-8' },
    method: 'POST', payload: raw, url: WHATSAPP_EVENTS_PATH })
  const read = async (id: string) => {
    const cur = await prisma.messageTemplate.findUniqueOrThrow({ where: { id: template.id }, select: { variants: true } })
    const found = (Array.isArray(cur.variants) ? (cur.variants as Array<Record<string, unknown>>) : [])
      .find((v) => v.id === id)
    if (!found) throw new Error(`Variant not found: ${id}`)
    return found
  }
  return { app, as: (userId: string) => { current = actorFor(seed.organizationId, userId) }, deliver, prisma, provider,
    read, seed, submit, template, variant, id: provider.id }
}

dbTest('Submit for approval sends the wording with positional fields and freezes their order', async (t) => {
  const f = await world(t)
  const draft = await f.variant()
  const response = await f.submit(draft.id)
  assert.equal(response.statusCode, 200, response.body)
  const { variant } = MessageTemplateVariantResponseSchema.parse(response.json().data)
  assert.equal(variant.approvalState, 'submitted')
  assert.deepEqual(variant.parameterOrder, ['first_name', 'date'])
  assert.equal(variant.providerCategory, 'utility')
  assert.equal(variant.providerTemplateId, `${ACCOUNT}/${f.id(1)}`)
  assert.ok(variant.submittedAt)
  // The channel's number names the business account; the wording goes as Meta reads it.
  assert.deepEqual(f.provider.state.accountsAsked, [f.seed.endpoints.chat.externalAccountId])
  assert.equal(f.provider.state.created[0]?.definition.components[0]?.text,
    'Dobrý den {{1}}, v {{2}} máme zavřeno. Omlouváme se!')
  assert.deepEqual(f.provider.state.created[0]?.definition.components[0]?.example?.body_text, [['Jana', 'sobota 14.']])
  // Submitted once: a second press has nothing to submit.
  const again = await f.submit(draft.id)
  assert.equal(again.statusCode, 409)
  assert.equal(again.json().error.code, 'OUTREACH_VARIANT_NOT_SUBMITTABLE')
  assert.equal(f.provider.state.created.length, 1)
})

dbTest('who may submit, and what cannot be', async (t) => {
  const f = await world(t)
  const draft = await f.variant()
  const sms = await f.variant({ approvalState: 'not_required', body: 'Ahoj {{first_name}}', channel: 'sms' })
  // A member who does not manage the WhatsApp channel cannot register wording with its account.
  f.as(f.seed.responder.id)
  const responder = await f.submit(draft.id)
  assert.equal(responder.statusCode, 403)
  assert.equal(responder.json().error.code, 'FORBIDDEN')
  // Another team's template answers as a missing one.
  f.as(f.seed.outsider.id)
  assert.equal((await f.submit(draft.id)).json().error.code, 'OUTREACH_TEMPLATE_NOT_FOUND')
  f.as(f.seed.manager.id)
  assert.equal((await f.submit(sms.id)).json().error.code, 'OUTREACH_VARIANT_NOT_SUBMITTABLE')
  // A provider refusal leaves the draft a draft.
  f.provider.state.refuseCreate = true
  const refused = await f.submit(draft.id)
  assert.equal(refused.statusCode, 502)
  assert.equal(refused.json().error.code, 'OUTREACH_WHATSAPP_SUBMIT_FAILED')
  assert.equal((await f.read(draft.id)).approvalState, 'draft')
  assert.equal(f.provider.state.created.length, 0)
  assert.equal((await f.read(draft.id)).providerTemplateId, null)
})

dbTest('a deployment without WhatsApp says so and accepts no events', async (t) => {
  const f = await world(t, { runtime: false })
  const draft = await f.variant()
  const response = await f.submit(draft.id)
  assert.equal(response.statusCode, 503)
  assert.equal(response.json().error.code, 'OUTREACH_WHATSAPP_UNAVAILABLE')
  assert.equal((await f.deliver(snsDelivery([{ event: 'APPROVED', id: '1' }]))).statusCode, 503)
})

dbTest('signed status events move a variant once; an unsigned or foreign one moves nothing', async (t) => {
  const f = await world(t)
  const first = await f.variant()
  const second = await f.variant({ body: 'Hallo {{first_name}}, am {{date}} geschlossen.', language: 'de' })
  assert.equal((await f.submit(first.id)).statusCode, 200)
  assert.equal((await f.submit(second.id)).statusCode, 200)
  // Another AWS customer's topic, correctly signed, is not ours.
  const foreign = await f.deliver(snsDelivery([{ event: 'APPROVED', id: f.id(1) }],
    'arn:aws:sns:eu-west-1:999999999999:someone-else'))
  assert.equal(foreign.statusCode, 403)
  const tampered = JSON.parse(snsDelivery([{ event: 'APPROVED', id: f.id(1) }])) as Record<string, string>
  tampered.Message = tampered.Message!.replace(f.id(1), f.id(2))
  assert.equal((await f.deliver(JSON.stringify(tampered))).statusCode, 403)
  assert.equal((await f.read(first.id)).approvalState, 'submitted')

  const delivery = snsDelivery([{ event: 'APPROVED', id: f.id(1) }, { event: 'REJECTED', id: f.id(2),
    reason: 'INVALID_FORMAT' }, { event: 'APPROVED', id: '55555' }])
  assert.equal((await f.deliver(delivery)).statusCode, 200)
  const approved = await f.read(first.id)
  assert.equal(approved.approvalState, 'approved')
  assert.ok(approved.decidedAt)
  const rejected = await f.read(second.id)
  assert.equal(rejected.approvalState, 'rejected')
  assert.equal(rejected.rejectionReason, 'INVALID_FORMAT')
  // SNS delivers again on any doubt; a replay moves nothing twice.
  assert.equal((await f.deliver(delivery)).statusCode, 200)
  assert.equal((await f.read(first.id)).decidedAt?.getTime(), approved.decidedAt?.getTime())
  // Meta's quality signals pause and reinstate an approved template.
  await f.deliver(snsDelivery([{ event: 'PAUSED', id: f.id(1) }]))
  assert.equal((await f.read(first.id)).approvalState, 'paused')
  await f.deliver(snsDelivery([{ event: 'REINSTATED', id: f.id(1) }]))
  assert.equal((await f.read(first.id)).approvalState, 'approved')
  await f.deliver(snsDelivery([{ event: 'DISABLED', id: f.id(1) }]))
  await f.deliver(snsDelivery([{ event: 'APPROVED', id: f.id(1) }]))
  assert.equal((await f.read(first.id)).approvalState, 'disabled')
})

dbTest('an edit after submission keeps the approved wording sending until its successor is approved', async (t) => {
  const f = await world(t)
  const rev1 = await f.variant()
  await f.submit(rev1.id)
  await f.deliver(snsDelivery([{ event: 'APPROVED', id: f.id(1) }]))
  // The edit: a new revision in draft beside the approved one.
  const rev2 = await f.variant({ body: 'Dobrý den {{first_name}}, v {{date}} máme zavřeno celý den.', revision: 2 })
  const sending = async () => (await outreachTemplateVariants(f.prisma, f.template.id, 'whatsapp')).get('cs')?.id
  assert.equal(await sending(), rev1.id)
  assert.equal((await f.submit(rev2.id)).statusCode, 200)
  assert.equal(await sending(), rev1.id, 'a submitted successor does not send yet')
  // Its own name with the provider: approving one revision never touches the other.
  assert.notEqual(f.provider.state.created[0]?.definition.name, f.provider.state.created[1]?.definition.name)
  await f.deliver(snsDelivery([{ event: 'REJECTED', id: f.id(2) }]))
  assert.equal(await sending(), rev1.id, 'a rejected successor leaves the approved wording sending')
  await f.deliver(snsDelivery([{ event: 'APPROVED', id: f.id(2) }]))
  assert.equal(await sending(), rev2.id)
  assert.equal((await f.read(rev1.id)).approvalState, 'approved')
})

dbTest('the poll asks about waiting variants at most every ten minutes and moves them as the webhook would', async (t) => {
  const f = await world(t)
  const waiting = await f.variant()
  const fresh = await f.variant({ language: 'de', body: 'Hallo {{first_name}}' })
  const broken = await f.variant({ language: 'sk', body: 'Ahoj {{first_name}}' })
  for (const row of [waiting, fresh, broken]) assert.equal((await f.submit(row.id)).statusCode, 200)
  const now = new Date()
  const past = new Date(now.getTime() - 11 * 60_000)
  const curTpl = await f.prisma.messageTemplate.findUniqueOrThrow({ where: { id: f.template.id }, select: { variants: true } })
  const curList = Array.isArray(curTpl.variants) ? (curTpl.variants as Array<Record<string, unknown>>) : []
  const staleIds = new Set([waiting.id, broken.id])
  await f.prisma.messageTemplate.update({
    where: { id: f.template.id },
    data: {
      variants: curList.map((v) => staleIds.has(String(v.id)) ? { ...v, updatedAt: past.toISOString() } : v) as never,
    },
  })
  f.provider.state.standing.set(f.id(1), 'APPROVED')
  // The third has no answer: the read fails, and the others are still asked.
  await pollWhatsAppTemplates(f.prisma, f.provider.client, now)
  assert.ok(f.provider.state.read.includes(f.id(1)))
  assert.ok(f.provider.state.read.includes(f.id(3)))
  assert.ok(!f.provider.state.read.includes(f.id(2)), 'asked about less than ten minutes ago')
  assert.equal((await f.read(waiting.id)).approvalState, 'approved')
  assert.equal((await f.read(broken.id)).approvalState, 'submitted')
  // Asked once: the same minute's second pass leaves them alone.
  const asked = f.provider.state.read.length
  await pollWhatsAppTemplates(f.prisma, f.provider.client, now)
  assert.equal(f.provider.state.read.filter((id) => [f.id(1), f.id(3)].includes(id)).length,
    f.provider.state.read.slice(0, asked).filter((id) => [f.id(1), f.id(3)].includes(id)).length)
})
