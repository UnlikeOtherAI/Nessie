import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { verifyDeliveryReceipts } from '../../packages/team-admin/test/sms-delivery-receipt-fixture.js'
import { registerCommsSmsWebhookRoutes } from '../src/routes/comms-sms-webhooks.js'
import type { CommsSmsRuntime } from '../src/routes/comms/sms-runtime.js'
import type { RouteDeps } from '../src/routes/types.js'
import { planProducerCase } from '../../worker/test-harness/producer-observation.js'

test('12.07 signed SMS status ingress settles the original message without starting work',
  { skip: !process.env.DATABASE_URL }, async t => {
    let first = true
    await verifyDeliveryReceipts(async (deps, key, fields) => {
      const app = Fastify()
      try {
        registerCommsSmsWebhookRoutes(app, { prisma: deps.prisma } as RouteDeps, deps as CommsSmsRuntime)
        const suffix = `?send=${key}`
        const canonical = deps.publicStatusUrl + suffix + Object.keys(fields).sort().map(k => k + fields[k]).join('')
        const signature = createHmac('sha1', deps.provider.config.webhookAuthToken).update(canonical).digest('base64')
        const post = (proof: string) => app.inject({ method: 'POST', url: '/api/comms/webhooks/sms/status' + suffix,
          headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': proof },
          payload: new URLSearchParams(fields).toString() })
        const where = { accountSid: fields.AccountSid!, messageSid: fields.MessageSid!,
          kind: 'delivery:' + fields.MessageStatus }
        const sent = () => deps.prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: key },
          select: { id: true, deliveredAt: true, conversation: { select: { organizationId: true } } } })
        const initial = await sent()
        const organizationId = initial.conversation.organizationId
        const counts = () => deps.prisma.run.count({ where: { agent: { organizationId } } })
        const runs = await counts()
        const allocation = await deps.prisma.smsAllocation.findFirstOrThrow({ where: { endpoint: { organizationId } },
          include: { endpoint: true } })
        const subject = { actor: fields.AccountSid!, agent: 'sms-receipt-worker', resource: initial.id,
          team: allocation.endpoint.teamId, fixtureRevision: key }
        const observe = first ? planProducerCase(['12.07', 'http-webhook', 'configured-service',
          'apply-delivery-status', 'write', 'delivery-record'], subject, { allow: 'valid provider signature',
          deny: 'invalid signature', partial: 'The webhook captures a receipt. The worker applies it.' }) : null
        first = false
        const before = await deps.prisma.smsReceipt.count({ where })
        const denied = await post('invalid-fixture-proof')
        assert.equal(denied.statusCode, 403)
        assert.equal(await deps.prisma.smsReceipt.count({ where }), before)
        observe?.('deny', 'api', { status: denied.statusCode }, { body: denied.body, receiptCount: before })
        observe?.('deny', 'agent', { noReceipt: before === 0 }, { message: await sent(), runs: await counts() })
        const response = await post(signature)
        assert.equal(response.statusCode, 200, response.body)
        const receipt = await deps.prisma.smsReceipt.findFirstOrThrow({ where })
        assert.equal(await deps.prisma.smsReceipt.count({ where }), 1)
        observe?.('allow', 'api', { status: response.statusCode }, { body: response.body, receipt: receipt.id })
        t.diagnostic(JSON.stringify({ entry: '12.07', receipt: receipt.id,
          send: key, status: fields.MessageStatus, allow: 200, deny: 403 }))
        return { receiptId: receipt.id, observeProcessed: async () => {
          const after = await counts()
          assert.equal(after, runs)
          observe?.('allow', 'agent', { receipt: receipt.id }, { message: await sent(), runs: after })
        } }
      } finally { await app.close() }
    })
  })
