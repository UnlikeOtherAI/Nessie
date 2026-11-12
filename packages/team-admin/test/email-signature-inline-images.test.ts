import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { buildOutboundMime, parseInboundEmail, type OutboundEmail } from '@nessie/agent-mail'
import { sealSecret } from '@nessie/comms-connect'

import { appendEmailSignature, renderEmailSignature, signatureInlineContentId } from '../src/email-signature.js'
import { loadSignatureInlineImages, SignatureInlineImageError } from '../src/email-signature-inline-images.js'
import { sendConnectedMailboxMail } from '../src/mailbox-send-actions.js'

/*
 * Signature pictures that ride inside the email (docs/standards/email-signatures.md):
 * the send fixes only cid → attachment, and the bytes are read from the
 * attachment through the FileService when the MIME is built.
 */

const ORGANIZATION_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const TEAM_ID = '44444444-4444-4444-8444-444444444444'
const CONNECTION_ID = '33333333-3333-4333-8333-333333333333'
const LOGO = 'aaaaaaaa-2222-4333-8444-555555555555'
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001', 'hex')

const fakeFiles = (stored: Record<string, { organizationId: string; mime: string; bytes: Buffer }>) => ({
  openStream: async (attachmentId: string, organizationId: string) => {
    const file = stored[attachmentId]
    if (!file || file.organizationId !== organizationId) return null
    return {
      attachment: { id: attachmentId, filename: 'logo.png', mime: file.mime, sizeBytes: BigInt(file.bytes.length) },
      stream: Readable.from([file.bytes]),
    } as never
  },
})
const files = fakeFiles({ [LOGO]: { organizationId: ORGANIZATION_ID, mime: 'image/png', bytes: PNG } })

/** The HTML part as written into the MIME: the parser swaps `cid:` for inline data, so read it raw. */
const rawHtmlPart = (raw: string): string => {
  const part = /Content-Type: text\/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n/
  const encoded = new RegExp(`${part.source}([A-Za-z0-9+/=\\r\\n]+?)\\r\\n--`).exec(raw)?.[1] ?? ''
  return Buffer.from(encoded.replace(/\r\n/g, ''), 'base64').toString('utf8')
}

const signedWithLogo = () => appendEmailSignature('Hello Petra', renderEmailSignature({
  bodyMarkdown: `![Logo](/api/attachments/${LOGO})\n**{FULL_NAME}**`, values: { FULL_NAME: 'Ada' },
  publicApiOrigin: 'https://api.nessie.test',
  publishedImages: new Map([[LOGO, { imageId: 'pub', mime: 'image/png', sizeBytes: PNG.length }]]),
}))

test('a signed message with a small picture round-trips with the picture inline by cid', async () => {
  const signed = signedWithLogo()
  assert.deepEqual(signed.inlineImages, [{ cid: signatureInlineContentId(LOGO), attachmentId: LOGO,
    mime: 'image/png', sizeBytes: PNG.length }])
  const inlineImages = await loadSignatureInlineImages(files, { organizationId: ORGANIZATION_ID, html: signed.html,
    images: signed.inlineImages })
  const raw = buildOutboundMime({ fromAddress: 'ada@acme.test', to: ['petra@example.test'], subject: 'Hi',
    messageId: 'sig@acme.test', text: signed.text, html: signed.html, inlineImages,
    attachments: [{ filename: 'a.txt', contentType: 'text/plain', content: Buffer.from('file') }] })
  assert.match(raw, /multipart\/mixed[\s\S]*multipart\/related[\s\S]*multipart\/alternative/)
  const parsed = await parseInboundEmail(Buffer.from(raw))
  assert.equal(parsed.textBody.trim(), 'Hello Petra\n\n-- \nLogo\nAda')
  assert.match(rawHtmlPart(raw), new RegExp(`src="cid:${signatureInlineContentId(LOGO)}"`))
  const picture = parsed.attachments.find((part) => part.inline)
  assert.equal(picture?.contentId, signatureInlineContentId(LOGO))
  assert.deepEqual(picture?.content, PNG)
  assert.equal(parsed.attachments.filter((part) => !part.inline).length, 1)
})

test('a picture that is not this organisation\'s, changed, or is not in the HTML refuses the send', async () => {
  const signed = signedWithLogo()
  const image = signed.inlineImages![0]!
  const load = (overrides: Partial<Parameters<typeof loadSignatureInlineImages>[1]>,
    source: { value: Parameters<typeof loadSignatureInlineImages>[0] } = { value: files }) =>
    loadSignatureInlineImages(source.value, { organizationId: ORGANIZATION_ID, html: signed.html, images: [image],
      ...overrides })
  const refused = (error: unknown) => error instanceof SignatureInlineImageError
  await assert.rejects(load({ organizationId: '99999999-1111-4111-8111-111111111111' }), refused)
  await assert.rejects(load({ images: [{ ...image, sizeBytes: image.sizeBytes + 1 }] }), refused)
  await assert.rejects(load({ images: [{ ...image, mime: 'image/gif' }] }), refused)
  await assert.rejects(load({ html: '<p>no pictures</p>' }), refused)
  await assert.rejects(load({}, { value: undefined }), refused)
  await assert.rejects(load({}, { value: fakeFiles({ [LOGO]: { organizationId: ORGANIZATION_ID, mime: 'text/html',
    bytes: PNG } }) }), refused)
  assert.deepEqual(await load({ images: undefined }), [])
})

test('a person\'s SMTP send carries the signature picture as an inline MIME part', async () => {
  let action: Record<string, unknown> | undefined
  const mimes: string[] = []
  const connection = {
    id: CONNECTION_ID, organizationId: ORGANIZATION_ID, ownerUserId: USER_ID, status: 'active',
    ownershipRevision: 0, teamId: null,
    address: 'ada@acme.test', imapHost: '127.0.0.1', imapPort: 1, imapSecurity: 'tls',
    smtpHost: '127.0.0.1', smtpPort: 1, smtpSecurity: 'tls', username: 'ada@acme.test',
  }
  const prisma = {
    organization: { findUnique: async ({ where }: { where: { id: string } }) => {
      assert.equal(where.id, ORGANIZATION_ID)
      return { externalOrgId: null }
    } },
    teamMember: { findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      assert.deepEqual(where, { teamId: TEAM_ID, userId: USER_ID,
        team: { project: { organizationId: ORGANIZATION_ID } } })
      return { teamId: TEAM_ID }
    } },
    mailboxConnection: { findFirst: async () => connection },
    mailboxSignatureSetting: { findUnique: async () => ({ enabled: true, agentIdentity: 'agent',
      agentSubtitle: null, contactUserId: null }) },
    emailSignatureTemplate: { findUnique: async () => ({
      bodyMarkdown: `![Logo](/api/attachments/${LOGO})\n**{FULL_NAME}**` }) },
    organizationMember: { findUnique: async ({ where }: { where: Record<string, unknown> }) => {
      assert.deepEqual(where, { organizationId_userId: { organizationId: ORGANIZATION_ID, userId: USER_ID } })
      return { deactivatedAt: null }
    }, findFirst: async () => ({ organization: { externalOrgId: null },
      user: { displayName: 'Ada' } }) },
    emailSignatureValue: { findMany: async () => [] },
    emailSignatureImage: { findMany: async () => [{ id: 'pub', attachmentId: LOGO,
      attachment: { mime: 'image/png', sizeBytes: BigInt(PNG.length) } }] },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work({
      $queryRaw: async () => [{ id: connection.id }],
      mailboxConnection: { findFirst: async () => ({ id: connection.id }) },
    }),
    commsEndpoint: { findUnique: async () => null },
    mailboxConnectionCredential: {
      findUnique: async () => ({ secretCiphertext: sealSecret('test-secret', 'password', 'mailbox.credential') }),
    },
    mailboxSendAction: {
      upsert: async ({ create }: { create: Record<string, unknown> }) => (action ??= { ...create, state: 'ready' }),
      updateMany: async ({ where, data }: { where: { state?: string }; data: Record<string, unknown> }) => {
        if (action?.state !== where.state) return { count: 0 }
        action = { ...action, ...data }
        return { count: 1 }
      },
    },
  } as unknown as PrismaClient
  const result = await sendConnectedMailboxMail(prisma,
    { organizationId: ORGANIZATION_ID, teamId: TEAM_ID, userId: USER_ID }, CONNECTION_ID,
    { body: 'Hello', idempotencyKey: '55555555-4444-4444-8444-444444444444', subject: 'Status',
      to: ['petra@example.test'] },
    { encryptionSecret: 'test-secret', files, sendMailbox: async (endpoints, email) => {
      mimes.push(buildOutboundMime({ ...(email as Omit<OutboundEmail, 'fromAddress'>),
        fromAddress: endpoints.address }))
    } })
  assert.equal(result.status, 'sent')
  assert.equal(mimes.length, 1)
  const parsed = await parseInboundEmail(Buffer.from(mimes[0]!))
  assert.match(rawHtmlPart(mimes[0]!), new RegExp(`src="cid:${signatureInlineContentId(LOGO)}"`))
  assert.equal(parsed.attachments.length, 1)
  assert.equal(parsed.attachments[0]?.inline, true)
  assert.deepEqual(parsed.attachments[0]?.content, PNG)

  // Without file storage the same signed send refuses before anything is claimed or dialled.
  action = undefined
  await assert.rejects(sendConnectedMailboxMail(prisma,
    { organizationId: ORGANIZATION_ID, teamId: TEAM_ID, userId: USER_ID }, CONNECTION_ID,
    { body: 'Hello', idempotencyKey: '66666666-4444-4444-8444-444444444444', subject: 'Status',
      to: ['petra@example.test'] },
    { encryptionSecret: 'test-secret', sendMailbox: async () => { throw new Error('must not dial') } }),
  (error: unknown) => error instanceof SignatureInlineImageError)
  assert.equal(action, undefined)
})
