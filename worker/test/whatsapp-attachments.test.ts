import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/runtime'
import { whatsappFileSource } from '../src/control/comms-attachments/whatsapp-source.js'
import type { CommsSourceDeps } from '../src/control/comms-attachments/sources.js'

const accountSid = 'AC' + 'a'.repeat(32), messageSid = 'MM' + 'b'.repeat(32), mediaSid = 'ME' + 'c'.repeat(32)
const mediaUrl = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages/${messageSid}/Media/${mediaSid}`
const encryption = 'synthetic-whatsapp-media-root', authToken = 'synthetic-subaccount-auth-token'
const endpointId = '5f7528fe-5d0b-4981-906f-c5e11d10d0de'
const fixture = (mutate?: (row: ReturnType<typeof receipt>) => void) => {
  const requests: Array<{ url: string; authorization: string | null }> = []
  const row = receipt()
  mutate?.(row)
  const prisma = { commsWhatsAppReceipt: { findFirst: async (input: unknown) => {
    assert.deepEqual(input, { where: { messageSid, kind: 'inbound', processedAt: { not: null },
      sender: { endpointId } }, include: { sender: { include: { business: true } } } })
    return row
  } } } as unknown as PrismaClient
  const deps: CommsSourceDeps = { prisma, encryptionKeyRing: encryption, metaClient: null, sms: null,
    threadTokenSecret: undefined, maxBytes: 1024,
    fetchImpl: async (input, init) => {
      const url = String(input), authorization = new Headers(init?.headers).get('authorization')
      requests.push({ url, authorization })
      if (url === mediaUrl) return new Response(null, { status: 302,
        headers: { location: 'https://media.example.test/short-lived-file' } })
      assert.equal(url, 'https://media.example.test/short-lived-file')
      assert.equal(authorization, null, 'subaccount credentials cannot follow a CDN redirect')
      return new Response(Buffer.from('%PDF-1.4\n%%EOF'), { headers: { 'content-type': 'application/pdf' } })
    } }
  const source = whatsappFileSource(deps, { providerMessageId: messageSid, stream: {
    externalStreamId: '+447700900099', endpoint: { id: endpointId, provider: 'whatsapp',
      organizationId: 'd0b4b5dc-cf73-4714-9adb-c080c720f453', metaPageConnectionId: null,
      mailboxConnectionId: null, monitorUserId: null },
  } })
  return { source, requests }
}
const receipt = () => ({ accountSid, messageSid,
  fields: { NumMedia: '1', MediaUrl0: mediaUrl, MediaContentType0: 'application/pdf' },
  sender: { business: { accountSid,
    authTokenCiphertext: sealSecret(encryption, authToken, AT_REST_SECRET_PURPOSE.commsWhatsAppCredential) } },
})

test('WhatsApp files use the frozen endpoint receipt and its subaccount, with credentials stripped on redirect', async () => {
  const f = fixture()
  const file = await f.source(0)
  assert.match(file.bytes.toString(), /^%PDF-1.4/)
  assert.equal(file.contentType, 'application/pdf')
  assert.deepEqual(f.requests, [
    { url: mediaUrl, authorization: 'Basic ' + Buffer.from(`${accountSid}:${authToken}`).toString('base64') },
    { url: 'https://media.example.test/short-lived-file', authorization: null },
  ])
})

test('foreign account receipts and foreign media URLs cannot cause a download', async () => {
  for (const mutate of [(row: ReturnType<typeof receipt>) => { row.sender.business.accountSid = 'AC' + 'd'.repeat(32) },
    (row: ReturnType<typeof receipt>) => { row.fields.MediaUrl0 = 'https://attacker.example/file' }]) {
    const f = fixture(mutate)
    await assert.rejects(f.source(0), (error: Error & { reason?: string }) => error.reason === 'gone')
    assert.deepEqual(f.requests, [])
  }
})
