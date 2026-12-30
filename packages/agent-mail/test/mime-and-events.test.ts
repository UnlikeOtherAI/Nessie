import assert from 'node:assert/strict'
import test from 'node:test'

import { sendOverSmtp } from '../src/smtp.js'
import { normalizeAddress } from '../src/address.js'
import { agentMailAddress, normalizeSenderRule, senderMatchesAnyRule, senderRuleCandidates } from '../src/agent-address.js'
import { buildOutboundMime, parseInboundEmail, replySubject } from '../src/mime.js'
import { resolveAgentMailReadiness } from '../src/readiness.js'
import { bounceIsPermanent, parseSesNotification } from '../src/ses-events.js'

test('inbound MIME parses into the stored shape, with HTML already sanitized', async () => {
  const raw = [
    'From: Petra <Petra@Example.COM>',
    'To: research@nessie.works',
    'Subject: Thursday works',
    'Message-ID: <M1@example.com>',
    'In-Reply-To: <M0@example.com>',
    'References: <M0@example.com>',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>See you then</p><script>alert(1)</script><img src="https://t.example/p.gif">',
  ].join('\r\n')

  const parsed = await parseInboundEmail(raw)
  assert.equal(parsed.fromAddress, 'petra@example.com')
  assert.equal(parsed.fromName, 'Petra')
  assert.equal(parsed.subject, 'Thursday works')
  assert.equal(parsed.rfcMessageId, 'm1@example.com')
  assert.equal(parsed.inReplyTo, 'm0@example.com')
  assert.deepEqual(parsed.references, ['m0@example.com'])
  assert.equal(parsed.classification, 'normal')
  assert.equal(parsed.htmlBody?.includes('alert'), false)
  assert.equal(parsed.blockedRemoteContent, true)
  assert.match(parsed.textBody, /See you then/)
  assert.match(parsed.snippet, /See you then/)
})

test('a mailing-list message parses as bulk from its headers', async () => {
  const raw = [
    'From: list@example.com',
    'To: research@nessie.works',
    'Subject: [dev] weekly digest',
    'List-Id: <dev.example.com>',
    'Precedence: bulk',
    '',
    'digest body',
  ].join('\r\n')
  const parsed = await parseInboundEmail(raw)
  assert.equal(parsed.classification, 'bulk')
})

test('outbound MIME carries the caller-supplied Message-ID and threading headers', () => {
  const mime = buildOutboundMime({
    bcc: ['blind@example.com'],
    fromAddress: 'research@nessie.works',
    fromName: 'Research',
    inReplyTo: 'm1@example.com',
    messageId: 'out-1@nessie.works',
    references: ['m0@example.com', 'm1@example.com'],
    subject: 'Re: Thursday works',
    text: 'Confirmed.',
    to: ['petra@example.com'],
  })
  assert.match(mime, /^From: Research <research@nessie\.works>/m)
  assert.match(mime, /^Message-ID: <out-1@nessie\.works>/m)
  assert.match(mime, /^In-Reply-To: <m1@example\.com>/m)
  assert.match(mime, /^References: <m0@example\.com> <m1@example\.com>/m)
  // Blind recipients ride the SES API destination; a Bcc header would disclose
  // them to every other recipient.
  assert.equal(/^Bcc:/m.test(mime), false)
  assert.equal(mime.includes('blind@example.com'), false)
})

test('no header line outgrows what a mail server takes, and a folded one reads back whole', async () => {
  const people = (name: string, count: number) =>
    Array.from({ length: count }, (_, index) => `${name}.${index}@department.example.com`)
  const references = Array.from({ length: 30 }, (_, index) => `m${index}.${'x'.repeat(40)}@mail.example.com`)
  const subject = `Re: ${'議事録と来週の予定について🙂'.repeat(12)}`
  const mime = buildOutboundMime({
    fromAddress: 'research@nessie.works', fromName: 'Výzkumné oddělení', messageId: 'out-1@nessie.works',
    to: people('to', 50), cc: people('cc', 50), bcc: people('bcc', 50), showBcc: true,
    inReplyTo: references.at(-1), references, subject, text: 'Confirmed.',
  })
  assert.ok(Math.max(...mime.split('\r\n').map((line) => line.length)) <= 78)
  const read = await parseInboundEmail(mime)
  assert.equal(read.subject, subject)
  assert.deepEqual(read.toAddresses, people('to', 50))
  assert.deepEqual(read.ccAddresses, people('cc', 50))
  assert.deepEqual(read.replyReferences.slice(0, -1), [references[0], ...references.slice(2)])
})

test('every address in Reply-To is read', async () => {
  const read = await parseInboundEmail('From: a@example.test\r\nReply-To: "Desk, 1" <desk@example.test>, sales@example.test\r\n\r\nHi')
  assert.deepEqual([read.replyToAddress, read.replyToAddresses], ['desk@example.test', ['desk@example.test', 'sales@example.test']])
})

test('a reply keeps the spelling of the ids it answers, which other mail systems compare exactly', async () => {
  const received = await parseInboundEmail([
    'From: petra@example.com', 'To: research@nessie.works', 'Subject: Plan',
    'Message-ID: <CAFx-Third@Mail.Example.com>', 'In-Reply-To: <Second@Example.com>',
    'References: <First@Example.com> <Second@Example.com>', '', 'Hi',
  ].join('\r\n'))
  assert.equal(received.rfcMessageId, 'cafx-third@mail.example.com')
  const mime = buildOutboundMime({
    fromAddress: 'research@nessie.works', messageId: 'out-2@nessie.works', subject: 'Re: Plan', text: 'Yes.',
    to: ['petra@example.com'], inReplyTo: received.rfcMessageId!, references: received.replyReferences,
  })
  assert.match(mime, /^In-Reply-To: <CAFx-Third@Mail\.Example\.com>\r$/m)
  assert.match(
    mime.replace(/\r\n[ \t]+/g, ' '),
    /^References: <First@Example\.com> <Second@Example\.com> <CAFx-Third@Mail\.Example\.com>\r$/m,
  )
})

test('an HTML message goes out with its text beside it and its way to unsubscribe', async () => {
  const mime = buildOutboundMime({
    fromAddress: 'hello@acme.test',
    fromName: 'Acme Coffee',
    html: '<p>Hello <strong>there</strong> ✓</p>',
    listUnsubscribe: {
      mailto: 'hello@acme.test',
      url: 'https://api.nessie.test/api/newsletter/unsubscribe/abc.def',
    },
    messageId: 'nl-1@acme.test',
    replyTo: 'hello@acme.test',
    subject: 'October news',
    text: 'Hello there ✓',
    to: ['petra@example.com'],
  })
  assert.match(mime, /^Content-Type: multipart\/alternative; boundary="/m)
  assert.match(mime, /^Reply-To: hello@acme\.test/m)
  assert.ok(mime.includes(
    '\r\nList-Unsubscribe: <https://api.nessie.test/api/newsletter/unsubscribe/abc.def>, <mailto:hello@acme.test?subject=unsubscribe>\r\n',
  ))
  assert.match(mime, /^List-Unsubscribe-Post: List-Unsubscribe=One-Click/m)
  // The text part comes first: a reader takes the last alternative it understands.
  assert.ok(mime.indexOf('text/plain') < mime.indexOf('text/html'))
  const parsed = await parseInboundEmail(mime)
  assert.equal(parsed.textBody, 'Hello there ✓')
  assert.match(parsed.htmlBody ?? '', /<strong>there<\/strong> ✓/)
  assert.equal(parsed.replyToAddress, 'hello@acme.test')
})

test('an HTML message with a file keeps both bodies and the file', async () => {
  const mime = buildOutboundMime({
    attachments: [{ content: Buffer.from('a,b\n1,2\n'), contentType: 'text/csv', filename: 'numbers.csv' }],
    fromAddress: 'hello@acme.test',
    html: '<p>See the file.</p>',
    messageId: 'nl-2@acme.test',
    subject: 'Numbers',
    text: 'See the file.',
    to: ['petra@example.com'],
  })
  assert.match(mime, /^Content-Type: multipart\/mixed; boundary="/m)
  const parsed = await parseInboundEmail(mime)
  assert.equal(parsed.textBody, 'See the file.')
  assert.match(parsed.htmlBody ?? '', /See the file\./)
})

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

test('inline pictures ride as multipart/related around the alternative, referenced by cid', async () => {
  const mime = buildOutboundMime({
    fromAddress: 'hello@acme.test',
    html: '<p>Hi</p><img src="cid:sig-1@nessie" alt="Logo">',
    inlineImages: [{ content: PNG, contentId: 'sig-1@nessie', contentType: 'image/png', filename: 'logo.png' }],
    messageId: 'inline-1@acme.test', subject: 'Hi', text: 'Hi', to: ['petra@example.com'],
  })
  assert.match(mime, /^Content-Type: multipart\/related; type="multipart\/alternative"; boundary="/m)
  assert.match(mime, /Content-ID: <sig-1@nessie>/)
  assert.doesNotMatch(mime, /data:image/)
  const parsed = await parseInboundEmail(mime)
  assert.equal(parsed.textBody, 'Hi')
  assert.match(parsed.htmlBody ?? '', /<p>Hi<\/p>/)
  assert.equal(parsed.attachments.length, 1)
  assert.equal(parsed.attachments[0]?.contentId, 'sig-1@nessie')
  assert.equal(parsed.attachments[0]?.inline, true)
  assert.equal(parsed.attachments[0]?.contentType, 'image/png')
  assert.deepEqual(parsed.attachments[0]?.content, PNG)
})

test('with ordinary files, mixed holds related, which holds the alternative and the pictures', async () => {
  const mime = buildOutboundMime({
    attachments: [{ content: Buffer.from('a,b\n'), contentType: 'text/csv', filename: 'numbers.csv' }],
    fromAddress: 'hello@acme.test',
    html: '<p>See the file.</p><img src="cid:sig-1@nessie">',
    inlineImages: [{ content: PNG, contentId: 'sig-1@nessie', contentType: 'image/png', filename: 'logo.png' }],
    messageId: 'inline-2@acme.test', subject: 'Numbers', text: 'See the file.', to: ['petra@example.com'],
  })
  assert.match(mime, /^Content-Type: multipart\/mixed; boundary="/m)
  const mixed = mime.indexOf('multipart/mixed')
  const related = mime.indexOf('Content-Type: multipart/related')
  const alternative = mime.indexOf('Content-Type: multipart/alternative')
  const picture = mime.indexOf('Content-ID: <sig-1@nessie>')
  const file = mime.indexOf('Content-Disposition: attachment')
  assert.ok(mixed < related && related < alternative && alternative < picture && picture < file)
  const parsed = await parseInboundEmail(mime)
  assert.equal(parsed.textBody, 'See the file.')
  assert.deepEqual(parsed.attachments.map((part) => [part.filename, part.inline, part.contentId]),
    [['logo.png', true, 'sig-1@nessie'], ['numbers.csv', false, null]])
})

test('inline pictures need an HTML part and a well-formed Content-ID', () => {
  const base = { fromAddress: 'hello@acme.test', messageId: 'inline-3@acme.test', subject: 'Hi', text: 'Hi',
    to: ['petra@example.com'] }
  const image = { content: PNG, contentId: 'sig-1@nessie', contentType: 'image/png', filename: 'logo.png' }
  assert.throws(() => buildOutboundMime({ ...base, inlineImages: [image] }), /HTML part/)
  assert.throws(() => buildOutboundMime({ ...base, html: '<p>Hi</p>',
    inlineImages: [{ ...image, contentId: 'sig>\r\nBcc: x@evil.test' }] }), /Content-ID|line break/)
})

test('an unsubscribe address that is not a web address is refused', () => {
  const base = { fromAddress: 'hello@acme.test', messageId: 'nl-3@acme.test', subject: 'Hi', text: 'Hi', to: ['a@example.com'] }
  assert.throws(() => buildOutboundMime({ ...base, listUnsubscribe: { url: 'javascript:alert(1)' } }), /http\(s\)/)
  assert.throws(() => buildOutboundMime({ ...base, listUnsubscribe: { url: 'https://x.test/a>, <mailto:evil@x.test' } }),
    /http\(s\)/)
  assert.throws(() => buildOutboundMime({ ...base, replyTo: 'a@example.com\r\nBcc: evil@example.com' }), /line break/)
})

test('outbound MIME refuses address and header injection before SMTP sees it', () => {
  const base = {
    fromAddress: 'research@nessie.works',
    messageId: 'out-1@nessie.works',
    subject: 'Hi',
    text: 'Hello',
    to: ['petra@example.com'],
  }
  assert.throws(() => buildOutboundMime({
    ...base, to: ['petra@example.com\r\nBcc: attacker@example.com'],
  }), /line break/)
  assert.throws(() => buildOutboundMime({
    ...base, subject: 'Hi\r\nBcc: attacker@example.com',
  }), /line break/)
  assert.throws(() => buildOutboundMime({
    ...base, inReplyTo: 'parent@example.com\nReferences: attacker@example.com',
  }), /line break/)
})

test('an outbound message round-trips back through the parser', async () => {
  const mime = buildOutboundMime({
    fromAddress: 'research@nessie.works',
    messageId: 'rt-1@nessie.works',
    subject: 'Ünïcode subject ✓',
    text: 'Body with ünïcode ✓',
    to: ['petra@example.com'],
  })
  const parsed = await parseInboundEmail(mime)
  assert.equal(parsed.subject, 'Ünïcode subject ✓')
  assert.equal(parsed.textBody, 'Body with ünïcode ✓')
  assert.equal(parsed.rfcMessageId, 'rt-1@nessie.works')
})

test('Re: is not stacked on a reply subject', () => {
  assert.equal(replySubject('Thursday'), 'Re: Thursday')
  assert.equal(replySubject('Re: Thursday'), 'Re: Thursday')
  assert.equal(replySubject('RE: Thursday'), 'RE: Thursday')
})

test('an SES receipt parses to envelope recipients, not to MIME headers', () => {
  const notification = parseSesNotification(
    JSON.stringify({
      mail: {
        commonHeaders: { to: ['decoy@other-tenant.example'] },
        destination: ['decoy@other-tenant.example'],
        messageId: 'ses-1',
        source: 'petra@example.com',
        timestamp: '2026-09-02T10:00:00.000Z',
      },
      notificationType: 'Received',
      receipt: {
        action: { bucketName: 'mail', objectKey: 'inbound/ses-1' },
        dmarcVerdict: { status: 'PASS' },
        recipients: ['Research@Nessie.Works'],
        spamVerdict: { status: 'PASS' },
        virusVerdict: { status: 'PASS' },
      },
    }),
  )
  assert.equal(notification?.kind, 'inbound')
  assert.deepEqual(
    notification?.kind === 'inbound' ? notification.envelopeRecipients : null,
    ['research@nessie.works'],
    'routing uses the envelope, which the sender cannot forge',
  )
  assert.equal(notification?.kind === 'inbound' ? notification.s3ObjectKey : null, 'inbound/ses-1')
})

test('bounce and complaint events parse, and only a permanent bounce suppresses', () => {
  const bounce = parseSesNotification(
    JSON.stringify({
      bounce: {
        bounceType: 'Permanent',
        bouncedRecipients: [{ emailAddress: 'gone@example.com' }],
        timestamp: '2026-09-02T10:00:00.000Z',
      },
      mail: { messageId: 'ses-2' },
      notificationType: 'Bounce',
    }),
  )
  assert.equal(bounce?.kind, 'bounce')
  assert.equal(bounce && bounce.kind !== 'inbound' ? bounceIsPermanent(bounce) : false, true)

  const transient = parseSesNotification(
    JSON.stringify({
      bounce: {
        bounceType: 'Transient',
        bouncedRecipients: [{ emailAddress: 'full@example.com' }],
        timestamp: '2026-09-02T10:00:00.000Z',
      },
      mail: { messageId: 'ses-3' },
      notificationType: 'Bounce',
    }),
  )
  assert.equal(
    transient && transient.kind !== 'inbound' ? bounceIsPermanent(transient) : true,
    false,
    'a full mailbox is reachable tomorrow — it must not retire a correspondent',
  )
})

test('an unrecognised SES payload is dropped, never guessed at', () => {
  assert.equal(parseSesNotification('{"hello":"world"}'), null)
  assert.equal(parseSesNotification('not json'), null)
})

test('an agent address is its mailbox id under the agent subdomain', () => {
  assert.equal(agentMailAddress('0B6F5D2E-1C3A-4E5F-8A9B-0C1D2E3F4A5B', 'Nessie.Works.'),
    '0b6f5d2e-1c3a-4e5f-8a9b-0c1d2e3f4a5b@agent.nessie.works')
})

test('sender rules are an exact address or a whole domain and its subdomains', () => {
  assert.equal(normalizeSenderRule(' Alerts@Sentry.io '), 'alerts@sentry.io')
  assert.equal(normalizeSenderRule('@Sentry.io'), '@sentry.io')
  assert.equal(normalizeSenderRule('sentry.io'), null)
  assert.equal(normalizeSenderRule('@not a domain'), null)
  assert.equal(normalizeSenderRule('two@@example.com'), null)
  const rules = ['@sentry.io', 'jane@example.com']
  assert.equal(senderMatchesAnyRule('noreply@md.sentry.io', rules), true)
  assert.equal(senderMatchesAnyRule('alerts@sentry.io', rules), true)
  assert.equal(senderMatchesAnyRule('alerts@evilsentry.io', rules), false)
  assert.equal(senderMatchesAnyRule('JANE@example.com', rules), true)
  assert.equal(senderMatchesAnyRule('john@example.com', rules), false)
  assert.deepEqual(senderRuleCandidates('a@md.sentry.io'), ['a@md.sentry.io', '@md.sentry.io', '@sentry.io'])
})

test('address normalization extracts from a display-name header and refuses junk', () => {
  assert.equal(normalizeAddress('Petra <Petra@Example.com>'), 'petra@example.com')
  assert.equal(normalizeAddress('not-an-address'), null)
  assert.equal(normalizeAddress(null), null)
})

test('readiness names the exact missing variables rather than degrading quietly', () => {
  const readiness = resolveAgentMailReadiness({
    customDomains: false,
    inboundPrefix: '',
    inboundRetentionDays: 30,
    maxInboundBytes: 1,
    maxSendsPerHour: 1,
    sesRegion: 'eu-west-1',
    snsTopicArn: undefined,
  })
  assert.equal(readiness.ready, false)
  assert.deepEqual(
    readiness.ready === false ? readiness.missing : [],
    ['NESSIE_EMAIL_DOMAIN', 'NESSIE_EMAIL_INBOUND_S3_BUCKET', 'NESSIE_EMAIL_SNS_TOPIC_ARN'],
  )

  const ready = resolveAgentMailReadiness({
    customDomains: false,
    domain: 'Nessie.Works',
    inboundBucket: 'mail',
    inboundPrefix: 'inbound/',
    inboundRetentionDays: 30,
    maxInboundBytes: 1,
    maxSendsPerHour: 1,
    sesRegion: 'eu-west-1',
    snsTopicArn: 'arn:aws:sns:eu-west-1:1:t',
  })
  assert.equal(ready.ready, true)
  assert.equal(ready.ready === true ? ready.config.domain : null, 'nessie.works')
})


test('configured automatic reply emits RFC loop protection and parses as non-normal mail', async () => {
  const mime = buildOutboundMime({ fromAddress: 'support@example.test', to: ['customer@example.test'],
    subject: 'Support', text: "Hello, I'm a good helper.", messageId: 'auto@example.test',
    autoSubmitted: 'auto-replied' })
  assert.match(mime, /^Auto-Submitted: auto-replied$/m)
  assert.notEqual((await parseInboundEmail(mime)).classification, 'normal')
  const ordinary = buildOutboundMime({ fromAddress: 'support@example.test', to: ['customer@example.test'],
    subject: 'Support', text: 'Hello', messageId: 'person@example.test' })
  assert.equal(/^Auto-Submitted:/m.test(ordinary), false)
})

test('outbound From display names with RFC 5322 specials are quoted to prevent mailbox injection', async () => {
  const mime = buildOutboundMime({
    fromAddress: 'support@example.test',
    fromName: 'CEO <ceo@victim.test>, Billing',
    messageId: 'from-quote@example.test',
    subject: 'Update',
    text: 'Hello',
    to: ['customer@example.test'],
  })
  assert.match(mime, /^From: "CEO <ceo@victim\.test>, Billing" <support@example\.test>$/m)
  const parsed = await parseInboundEmail(mime)
  assert.equal(parsed.fromAddressCount, 1)
  assert.equal(parsed.fromAddress, 'support@example.test')
})

test('SMTP multipart preserves the PDF name, MIME type and bytes', async () => {
  const content = Buffer.alloc(2_300_000, 0xff)
  content.write('%PDF-1.7')
  const mime = buildOutboundMime({
    fromAddress: 'sender@example.test', to: ['recipient@example.test'], messageId: 'report@example.test',
    subject: 'Report', text: 'Attached.', attachments: [{ content, contentType: 'application/pdf', filename: 'report.pdf' }],
  })
  assert.match(mime, /^Content-Type: multipart\/mixed;/m)
  const { attachments } = await parseInboundEmail(mime)
  assert.equal(attachments.length, 1)
  assert.equal(attachments[0]?.filename, 'report.pdf')
  assert.equal(attachments[0]?.contentType, 'application/pdf')
  assert.ok(attachments[0]?.content.equals(content))
})

test('SMTP checks encoded octets against EHLO SIZE before starting the envelope', async () => {
  let writes = 0
  const session = { capabilities: { lines: ['AUTH PLAIN', 'SIZE 10'] }, wire: { write: () => { writes++ } } }
  await assert.rejects(sendOverSmtp(session as never, {
    from: 'sender@example.test', recipients: ['recipient@example.test'], mime: '☕☕☕',
  }), /SMTP server limit of 10 bytes/)
  assert.equal(writes, 0)
})
