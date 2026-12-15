import assert from 'node:assert/strict'
import test from 'node:test'

import { CommsMediaError } from '../src/comms-media-download.js'
import { smsDownloadMedia, smsInboundMedia } from '../src/sms-provider-media.js'
import { SmsInboundWebhook } from '../src/sms-provider-webhook.js'
import type { SmsProviderContext } from '../src/sms-provider-request.js'

/*
 * An MMS's files (docs/standards/clients-meta-channels.md → "Files"): the
 * callback's media list is read only for this account's media of this
 * message, and the account key goes only to Twilio's own origin.
 */

const ACCOUNT = `AC${'a'.repeat(32)}`
const MESSAGE = `MM${'b'.repeat(32)}`
const MEDIA = `ME${'c'.repeat(32)}`
const mediaUrl = (account = ACCOUNT, message = MESSAGE, media = MEDIA) =>
  `https://api.twilio.com/2010-04-01/Accounts/${account}/Messages/${message}/Media/${media}`

test('an MMS callback is accepted and its media read in order, this account\'s only', () => {
  const fields = {
    AccountSid: ACCOUNT, MessageSid: MESSAGE, From: '+447700900456', To: '+447700900123',
    Body: 'Fotka rozbitého balíku 📦', NumMedia: '3',
    MediaUrl0: mediaUrl(), MediaContentType0: 'image/jpeg',
    MediaUrl1: mediaUrl(`AC${'d'.repeat(32)}`), MediaContentType1: 'image/png',
    MediaUrl2: 'https://evil.example/2010-04-01/Accounts/x/Messages/y/Media/z', MediaContentType2: 'audio/amr',
  }
  assert.equal(SmsInboundWebhook.parse(fields).NumMedia, '3')
  assert.deepEqual(smsInboundMedia(fields, { accountSid: ACCOUNT, messageSid: MESSAGE }), [
    { mediaSid: MEDIA, contentType: 'image/jpeg' }, null, null,
  ])
  assert.deepEqual(smsInboundMedia({ NumMedia: '0' }, { accountSid: ACCOUNT, messageSid: MESSAGE }), [])
})

test('the media is read at Twilio with the key, and its signed copy without it', async () => {
  const requests: Array<{ url: string; authorization: string | null }> = []
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    requests.push({ url: String(url), authorization: headers.get('authorization') })
    if (String(url).startsWith('https://api.twilio.com/')) {
      return new Response(null, { status: 307, headers: { location: 'https://media.twiliocdn.example/signed?x=1' } })
    }
    return new Response(Buffer.from('JPEGBYTES'), { headers: { 'content-type': 'image/jpeg' } })
  }) as SmsProviderContext['fetchImpl']
  const context: SmsProviderContext = {
    config: { accountSid: ACCOUNT, apiKeySid: `SK${'e'.repeat(32)}`, apiKeySecret: 'secret', webhookAuthToken: 'token' },
    fetchImpl,
  }
  const file = await smsDownloadMedia(context, { messageSid: MESSAGE, mediaSid: MEDIA, maxBytes: 1024 })
  assert.equal(file.bytes.toString(), 'JPEGBYTES')
  assert.equal(requests[0]!.url, mediaUrl())
  assert.match(requests[0]!.authorization ?? '', /^Basic /)
  assert.deepEqual(requests[1], { url: 'https://media.twiliocdn.example/signed?x=1', authorization: null })
  await assert.rejects(smsDownloadMedia(context, { messageSid: MESSAGE, mediaSid: MEDIA, maxBytes: 4 }),
    (error: unknown) => error instanceof CommsMediaError && error.reason === 'too_large')
})
