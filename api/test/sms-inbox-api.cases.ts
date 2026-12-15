import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import test from 'node:test'
import { captureSmsReceipt, processSmsReceipt } from '@nessie/team-admin'
import { createSmsApiFixture } from './sms-api-fixture.js'

test('signed branded and short-code messages are readable by the allocated team; unknown destinations are refused',
  { timeout: 120_000 }, async () => {
    const f = await createSmsApiFixture()
    try {
      const path = `/api/comms/webhooks/sms/inbound?allocation=${f.allocation.id}`
      await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: { status: 'active' } })
      await f.prisma.commsEndpoint.update({ where: { id: f.allocation.endpointId }, data: { status: 'active' } })
      const senders = new Map<string, string>()
      const providerFetch = f.transport.provider.fetchImpl
      f.transport.provider.fetchImpl = async (target, init) => {
        const response = await providerFetch(target, init)
        const sid = new URL(String(target)).pathname.split('/').at(-1)?.replace('.json', '')
        return senders.has(sid!)
          ? Response.json({ ...await response.json() as object, from: senders.get(sid!) }) : response
      }
      const post = (fields: Record<string, string>) => f.app.inject({ method: 'POST', url: path,
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': createHmac('sha1',
          f.transport.provider.config.webhookAuthToken).update(Object.keys(fields).sort().reduce((text, key) =>
          text + key + fields[key], `https://sms-api.example.test${path}`)).digest('base64') },
        payload: new URLSearchParams(fields).toString() })
      for (const from of ['Apple', '12345']) {
        const sid = 'SM' + randomUUID().replaceAll('-', '')
        senders.set(sid, from)
        const fields = { AccountSid: f.number.accountSid, MessageSid: sid,
          From: from, To: f.number.number, Body: 'Synthetic inbound message', NumMedia: '0' }
        const response = await post(fields)
        assert.equal(response.statusCode, 200, response.body)
        assert.equal(response.body, '<Response/>')
        const receipt = await f.prisma.smsReceipt.findFirstOrThrow({ where: { messageSid: sid } })
        assert.equal(receipt.senderAdmissionStatus, 'denied')
        await processSmsReceipt(f.prisma, { receiptId: receipt.id,
          onEligibleInbound: async () => { assert.fail('Passive delivery cannot wake an agent') } })
        const list = await f.app.inject({ url: '/api/v1/comms/conversations?view=all',
          headers: { authorization: `Bearer ${f.memberToken}` } })
        assert.equal(list.statusCode, 200, list.body)
        const rows = list.json().data.conversations as { customerLabel: string }[]
        assert.ok(rows.some(row => row.customerLabel === from))
        const unknown = { ...fields, MessageSid: 'SM' + randomUUID().replaceAll('-', ''), To: '+447700900000' }
        assert.equal((await post(unknown)).statusCode, 404)
        assert.equal(await f.prisma.smsReceipt.count({ where: { messageSid: unknown.MessageSid } }), 0)
      }
      // Replaying a historical ordinary-number denial must not make a new UOA
      // request with a changed scope or promote that original verdict.
      const fields = { AccountSid: f.number.accountSid, MessageSid: 'SM' + randomUUID().replaceAll('-', ''),
        From: '+447700900456', To: f.number.number, Body: 'Synthetic retry', NumMedia: '0' }
      const id = await captureSmsReceipt(f.prisma, { kind: 'inbound', accountSid: f.number.accountSid,
        allocationId: f.allocation.id, fields, readInboundCreation: async () => new Date() })
      assert.equal((await post(fields)).statusCode, 200)
      assert.equal((await f.prisma.smsReceipt.findUniqueOrThrow({ where: { id } })).senderAdmissionStatus, 'denied')
      const unauthenticated = await f.app.inject({ url: '/api/v1/comms/conversations?view=all' })
      assert.equal(unauthenticated.statusCode, 401)
    } finally { await f.close() }
  })
