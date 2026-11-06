import assert from 'node:assert/strict'
import { createHmac, randomInt, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { AT_REST_SECRET_PURPOSE, sealSecret, toEncryptionKeyRing } from '@nessie/runtime'
import { createWhatsAppProvider, processWhatsAppReceipt, sweepWhatsAppReceipts,
  publishWhatsAppReceiptRealtime, type WhatsAppRuntime } from '@nessie/team-admin'
import { whatsappProviderFixture } from '../../packages/team-admin/test/whatsapp-provider-fixture.js'
import { registerWhatsAppWebhookRoutes } from '../src/routes/comms/whatsapp-webhooks.js'
import { withFixture, type CommsFixture } from './comms-fixture.js'

const sid = (prefix: string) => prefix + randomUUID().replaceAll('-', '')
const publicOrigin = 'https://api.example.test'
const fixture = async (run: (f: CommsFixture & {
  runtime: WhatsAppRuntime; provider: ReturnType<typeof whatsappProviderFixture>;
  senderId: string; endpointId: string; messageSid: string; from: string; to: string;
  fields: Record<string, string>; callback: string
}) => Promise<void>, ready = true) => withFixture(async f => {
  const provider = whatsappProviderFixture(createWhatsAppProvider)
  const phoneNumber = `+447700900${randomInt(100, 999)}`, from = 'whatsapp:+447700900099'
  const endpoint = await f.prisma.commsEndpoint.create({ data: { organizationId: f.organizationId,
    teamId: f.teamId, provider: 'whatsapp', label: 'Support WhatsApp', address: phoneNumber,
    externalAccountId: `${provider.child.accountSid}:${sid('XE')}`, status: 'read_only' } })
  const session = await f.prisma.commsWhatsAppConnectSession.create({ data: {
    organizationId: f.organizationId, teamId: f.teamId, userId: f.memberId, idempotencyKey: randomUUID(),
    phoneNumber, displayName: 'Support WhatsApp', expiresAt: new Date(Date.now() + 900_000),
  } })
  const encryption = 'synthetic-whatsapp-intake-root'
  const business = await f.prisma.commsWhatsAppBusiness.create({ data: {
    organizationId: f.organizationId, teamId: f.teamId, wabaId: `${Date.now()}${randomInt(100, 999)}`,
    parentAccountSid: provider.parent.accountSid, accountSid: provider.child.accountSid,
    authTokenCiphertext: sealSecret(encryption, provider.child.authToken,
      AT_REST_SECRET_PURPOSE.commsWhatsAppCredential),
    keyVersion: toEncryptionKeyRing(encryption).activeVersion, state: 'ready',
  } })
  const sender = await f.prisma.commsWhatsAppSender.create({ data: {
    organizationId: f.organizationId, teamId: f.teamId, businessId: business.id, sessionId: session.id,
    endpointId: ready ? endpoint.id : null, phoneNumber, state: 'pending',
    createAttemptedAt: new Date(Date.now() - 60_000),
  } })
  const runtime: WhatsAppRuntime = { prisma: f.prisma, encryption, provider: provider.provider,
    publicOrigin, appId: '11111111111', configurationId: '22222222222', solutionId: '33333333333',
    graphVersion: 'v26.0', admitNew: false, signupVerifier: { appId: '11111111111', verify: async () => {
      throw new Error('No Facebook work is part of receipt intake')
    } } }
  const messageSid = sid('SM'), to = `whatsapp:${phoneNumber}`
  const fields = { AccountSid: provider.child.accountSid, MessageSid: messageSid, From: from, To: to,
    NumMedia: '0', Body: 'The callback is only a notification.' }
  provider.messages.set(messageSid, { sid: messageSid, account_sid: provider.child.accountSid, from, to,
    direction: 'inbound', status: 'received', date_created: new Date().toUTCString(), body: 'Bonjour, je veux un rendez-vous.',
    num_media: '0', error_code: null })
  try { await run({ ...f, runtime, provider, senderId: sender.id, endpointId: endpoint.id,
    messageSid, from, to, fields, callback: `/api/comms/webhooks/whatsapp/${sender.id}/inbound` }) }
  finally {
    await f.prisma.commsWhatsAppReceipt.deleteMany({ where: { organizationId: f.organizationId } })
    await f.prisma.commsWhatsAppSender.deleteMany({ where: { organizationId: f.organizationId } })
    await f.prisma.commsWhatsAppConnectSession.deleteMany({ where: { organizationId: f.organizationId } })
    await f.prisma.commsWhatsAppBusiness.deleteMany({ where: { organizationId: f.organizationId } })
  }
})
const signature = (url: string, fields: Record<string, string>, token: string) => createHmac('sha1', token)
  .update(Object.keys(fields).sort().reduce((value, key) => value + key + fields[key], publicOrigin + url)).digest('base64')

test('a signed username-only arrival preserves its opaque address and channel-scoped identity', () => fixture(async f => {
  const app = Fastify()
  registerWhatsAppWebhookRoutes(app, f.runtime)
  const address = 'US.ABC447700900099'
  const from = `whatsapp:${address}`
  const fields = { ...f.fields, From: from, ExternalUserId: from }
  f.provider.messages.set(f.messageSid, { ...f.provider.messages.get(f.messageSid)!, from })
  try {
    const response = await app.inject({ method: 'POST', url: f.callback,
      payload: new URLSearchParams(fields).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': signature(f.callback, fields, f.provider.child.authToken) } })
    assert.equal(response.statusCode, 200, response.body)
    const receipt = await f.prisma.commsWhatsAppReceipt.findFirstOrThrow({ where: { senderId: f.senderId } })
    await processWhatsAppReceipt(f.runtime, receipt.id)
    await processWhatsAppReceipt(f.runtime, receipt.id)
    const stream = await f.prisma.commsStream.findUniqueOrThrow({ where: {
      endpointId_externalStreamId: { endpointId: f.endpointId, externalStreamId: address },
    }, include: { identity: true, endpoint: true, messages: true } })
    assert.equal(stream.customerAddress, address)
    assert.equal(stream.identity?.senderKey, address)
    assert.equal(stream.identity?.providerScope, stream.endpoint.externalAccountId)
    assert.equal(stream.messages.length, 1)
    assert.equal(await f.prisma.commsContactIdentity.count({ where: {
      organizationId: f.organizationId, provider: 'whatsapp', senderKey: '+447700900099',
    } }), 0, 'letters and country code are never stripped to manufacture a phone identity')
  } finally { await app.close() }
}))

test('signed HTTP intake survives provider outage, deduplicates and projects readback into the pinned Inbox', () => fixture(async f => {
  const app = Fastify()
  registerWhatsAppWebhookRoutes(app, f.runtime)
  const post = (fields = f.fields, signedUrl = f.callback, token = f.provider.child.authToken) => app.inject({
    method: 'POST', url: f.callback, payload: new URLSearchParams(fields).toString(),
    headers: { 'content-type': 'application/x-www-form-urlencoded',
      'x-twilio-signature': signature(signedUrl, fields, token) },
  })
  try {
    f.provider.state.unavailable = true
    assert.equal((await post(f.fields, f.callback, f.provider.parent.authToken)).statusCode, 403)
    assert.equal((await post(f.fields, f.callback + '?wrong=1')).statusCode, 403)
    const altered = { ...f.fields, To: 'whatsapp:+447700900098' }
    assert.equal((await post(altered)).statusCode, 403)
    const accepted = await Promise.all(Array.from({ length: 4 }, () => post()))
    assert.ok(accepted.every(result => result.statusCode === 200), accepted.map(result => result.body).join('\n'))
    assert.equal(f.provider.state.requests, 0, 'provider outage cannot prevent durable callback capture')
    const receipts = await f.prisma.commsWhatsAppReceipt.findMany({ where: { senderId: f.senderId } })
    assert.equal(receipts.length, 1)
    const receipt = receipts[0]!
    await assert.rejects(processWhatsAppReceipt(f.runtime, receipt.id))
    const pending = await f.prisma.commsWhatsAppReceipt.findUniqueOrThrow({ where: { id: receipt.id } })
    assert.equal(pending.processedAt, null)
    f.provider.state.unavailable = false
    await Promise.all(Array.from({ length: 3 }, () => processWhatsAppReceipt(f.runtime, receipt.id)))
    const messages = await f.prisma.commsMessage.findMany({ where: { providerMessageId: f.messageSid },
      include: { stream: true } })
    assert.equal(messages.length, 1)
    assert.equal(messages[0]!.body, 'Bonjour, je veux un rendez-vous.')
    assert.equal(messages[0]!.stream?.endpointId, f.endpointId)
    assert.equal(messages[0]!.stream?.customerAddress, '+447700900099')
    const conversation = await f.prisma.commsConversation.findUniqueOrThrow({
      where: { id: messages[0]!.conversationId } })
    assert.equal(conversation.state, 'needs_reply')
    await processWhatsAppReceipt(f.runtime, receipt.id)
    assert.equal((await f.prisma.commsConversation.findUniqueOrThrow({
      where: { id: conversation.id } })).revision, conversation.revision, 'replay cannot advance the conversation fence')
    const events: unknown[] = []
    await publishWhatsAppReceiptRealtime(f.prisma, { publishWs: async (...args) => { events.push(args) } }, receipt.id)
    assert.equal(events.length, 1)
    assert.equal(JSON.stringify(events).includes(messages[0]!.body), false)
    assert.equal(JSON.stringify(events).includes(f.teamId), true)
    await assert.rejects(f.prisma.commsWhatsAppReceipt.update({ where: { id: receipt.id },
      data: { fields: { ...f.fields, Body: 'changed' } } }))
    assert.equal((await post()).statusCode, 200)
  } finally { await app.close() }
}))

test('readback refuses another account, sender, direction or earlier connection; retained work recovers itself', () => fixture(async f => {
  const app = Fastify()
  registerWhatsAppWebhookRoutes(app, f.runtime)
  try {
    const response = await app.inject({ method: 'POST', url: f.callback,
      payload: new URLSearchParams(f.fields).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': signature(f.callback, f.fields, f.provider.child.authToken) } })
    assert.equal(response.statusCode, 200)
    const receipt = await f.prisma.commsWhatsAppReceipt.findFirstOrThrow({ where: { senderId: f.senderId } })
    const original = f.provider.messages.get(f.messageSid)!
    for (const override of [{ account_sid: f.provider.parent.accountSid }, { to: 'whatsapp:+447700900098' },
      { direction: 'outbound-api' }, { date_created: new Date(Date.now() - 300_000).toUTCString() }]) {
      f.provider.messages.set(f.messageSid, { ...original, ...override })
      await assert.rejects(processWhatsAppReceipt(f.runtime, receipt.id))
      const rejected = await f.prisma.commsWhatsAppReceipt.findUniqueOrThrow({ where: { id: receipt.id } })
      assert.equal(rejected.verifiedAt, null)
    }
    f.provider.messages.set(f.messageSid, original)
    const now = new Date(Date.now() + 600_000)
    await Promise.all([sweepWhatsAppReceipts(f.prisma, now), sweepWhatsAppReceipts(f.prisma, now)])
    const recovered = await f.prisma.queueJob.findMany({ where: {
      idempotencyKey: { startsWith: `whatsapp-receipt:${receipt.id}:recovery:` } } })
    assert.equal(recovered.length, 1)
    await processWhatsAppReceipt(f.runtime, receipt.id)
    assert.ok((await f.prisma.commsWhatsAppReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).processedAt)
  } finally { await app.close() }
}))

test('callbacks reject repeated fields and unexpected query parameters before creating receipt work', () => fixture(async f => {
  const app = Fastify()
  registerWhatsAppWebhookRoutes(app, f.runtime)
  try {
    for (const request of [{ url: f.callback, payload: new URLSearchParams(f.fields) + '&Body=second' },
      { url: f.callback + '?send=' + randomUUID(), payload: new URLSearchParams(f.fields).toString() }]) {
      assert.equal((await app.inject({ method: 'POST', ...request,
        headers: { 'content-type': 'application/x-www-form-urlencoded',
          'x-twilio-signature': signature(f.callback, f.fields, f.provider.child.authToken) } })).statusCode, 400)
    }
    assert.equal(await f.prisma.commsWhatsAppReceipt.count({ where: { senderId: f.senderId } }), 0)
  } finally { await app.close() }
}))

test('an arrival before channel creation retains its verified receipt and appears once the same sender is ready',
  () => fixture(async f => {
    const app = Fastify()
    registerWhatsAppWebhookRoutes(app, f.runtime)
    try {
      assert.equal((await app.inject({ method: 'POST', url: f.callback,
        payload: new URLSearchParams(f.fields).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded',
          'x-twilio-signature': signature(f.callback, f.fields, f.provider.child.authToken) } })).statusCode, 200)
      const receipt = await f.prisma.commsWhatsAppReceipt.findFirstOrThrow({ where: { senderId: f.senderId } })
      await assert.rejects(processWhatsAppReceipt(f.runtime, receipt.id), /WHATSAPP_CHANNEL_NOT_READY/)
      const verified = await f.prisma.commsWhatsAppReceipt.findUniqueOrThrow({ where: { id: receipt.id } })
      assert.ok(verified.verifiedAt)
      assert.equal(verified.processedAt, null)
      await f.prisma.commsWhatsAppSender.update({ where: { id: f.senderId }, data: { endpointId: f.endpointId } })
      f.provider.state.unavailable = true
      await processWhatsAppReceipt(f.runtime, receipt.id)
      assert.equal(await f.prisma.commsMessage.count({ where: { providerMessageId: f.messageSid } }), 1)
    } finally { await app.close() }
  }, false))

test('delivery readback binds the exact outgoing attempt and late reports cannot undo a read receipt', () => fixture(async f => {
  const app = Fastify()
  registerWhatsAppWebhookRoutes(app, f.runtime)
  try {
    await app.inject({ method: 'POST', url: f.callback, payload: new URLSearchParams(f.fields).toString(),
      headers: { 'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': signature(f.callback, f.fields, f.provider.child.authToken) } })
    const inbound = await f.prisma.commsWhatsAppReceipt.findFirstOrThrow({ where: { senderId: f.senderId } })
    await processWhatsAppReceipt(f.runtime, inbound.id)
    const original = await f.prisma.commsMessage.findFirstOrThrow({ where: { providerMessageId: f.messageSid } })
    const sendKey = randomUUID(), messageSid = sid('SM')
    const outgoing = await f.prisma.commsMessage.create({ data: {
      conversationId: original.conversationId, streamId: original.streamId, clientRequestId: sendKey,
      kind: 'outbound', body: 'Your appointment is tomorrow.', occurredAt: new Date(),
      dispatchedAt: new Date(), deliveryState: 'dispatching',
    } })
    const callback = `/api/comms/webhooks/whatsapp/${f.senderId}/status?send=${sendKey}`
    const sendReceipt = async (status: string, url = callback) => {
      f.provider.messages.set(messageSid, { sid: messageSid, account_sid: f.provider.child.accountSid,
        from: f.to, to: f.from, direction: 'outbound-api', status, body: outgoing.body, num_media: '0',
        date_created: new Date().toUTCString(), error_code: null })
      const fields = { AccountSid: f.provider.child.accountSid, MessageSid: messageSid, MessageStatus: status }
      assert.equal((await app.inject({ method: 'POST', url,
        payload: new URLSearchParams(fields).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded',
          'x-twilio-signature': signature(url, fields, f.provider.child.authToken) } })).statusCode, 200)
      const receipt = await f.prisma.commsWhatsAppReceipt.findFirstOrThrow({ where: { senderId: f.senderId,
        messageSid, kind: `delivery:${status}`, notificationKey: url === callback ? sendKey : 'sender' } })
      return receipt
    }
    const global = await sendReceipt('read', callback.split('?')[0]!)
    await assert.rejects(processWhatsAppReceipt(f.runtime, global.id), /WHATSAPP_OUTBOUND_RECEIPT_UNMATCHED/)
    const correlated = await sendReceipt('read')
    assert.notEqual(correlated.id, global.id, 'both signed callback URLs retain their own evidence')
    await processWhatsAppReceipt(f.runtime, correlated.id)
    await processWhatsAppReceipt(f.runtime, global.id)
    assert.equal((await sendReceipt('read')).id, correlated.id, 'each callback deduplicates independently')
    await assert.rejects(f.prisma.commsWhatsAppReceipt.update({ where: { id: correlated.id },
      data: { notificationKey: 'sender', sendKey: null } }), /immutable/)
    const read = await f.prisma.commsMessage.findUniqueOrThrow({ where: { id: outgoing.id } })
    assert.equal(read.providerMessageId, messageSid)
    assert.equal(read.deliveryState, 'sent')
    assert.ok(read.readAt)
    assert.ok(read.deliveredAt)
    await processWhatsAppReceipt(f.runtime, (await sendReceipt('queued')).id)
    await processWhatsAppReceipt(f.runtime, (await sendReceipt('failed')).id)
    const final = await f.prisma.commsMessage.findUniqueOrThrow({ where: { id: outgoing.id } })
    assert.equal(final.deliveryState, 'sent')
    assert.equal(final.providerDeliveryStatus, 'read')
    assert.equal(await f.prisma.commsMessage.count({ where: { providerMessageId: messageSid } }), 1)
  } finally { await app.close() }
}))
