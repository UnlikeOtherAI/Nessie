import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'

import { Prisma, type Attachment, type PrismaClient } from '@prisma/client'
import { renderEmailPicture } from '@nessie/runtime'
import { EMAIL_MEDIA_LIMITS, type AuthorizedActionContext } from '@nessie/schemas'

import { renderEmailBody } from '../src/email-body.js'
import type { EmailDocumentLinks, EmailDocumentTarget } from '../src/email-document-links.js'
import { checkEmailBodyMedia, EmailMediaError, prepareEmailBodyMedia, resolveEmailBodyMedia,
  type EmailPicturePublishDeps } from '../src/email-media.js'
import { emailBodyContentId } from '../src/email-media-resolve.js'
import { appendEmailSignature, isStoredBodyOf } from '../src/email-signature.js'
import { loadSignatureInlineImages, SignatureInlineImageError } from '../src/email-signature-inline-images.js'

const ORG = '11111111-1111-4111-8111-111111111111'
const TEAM = '22222222-2222-4222-8222-222222222222'
const USER = '33333333-3333-4333-8333-333333333333'
const SOURCE = '44444444-4444-4444-8444-444444444444'
const RENDITION = '55555555-5555-4555-8555-555555555555'
const SPACE = '66666666-6666-4666-8666-666666666666'
const PAGE = '77777777-7777-4777-8777-777777777777'
const ASSET_BASE = 'https://assets.example.test'
const API = 'https://api.example.test'
const PUBLIC = 'https://work.example.test/shared/receipt'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4zxDwHwAFoAJPtrD2LgAAAABJRU5ErkJggg==', 'base64')
const picture = `/api/attachments/${SOURCE}`
const document = `/documents/${SPACE}/${PAGE}`
const target: EmailDocumentTarget = { pageId: PAGE, url: PUBLIC, title: 'Report', viewer: 'pdf',
  mime: 'application/pdf', sizeBytes: '76800' }

test('pictures, links and cards have readable text and safe responsive HTML', () => {
  const label = 'Česky "fotka" <图> \\[日本語\\] \\*étoile\\*'
  const textLabel = 'Česky "fotka" <图> [日本語] *étoile*'
  const body = `![${label}](${picture})\n\n[![Vidéo](${picture}#play)](https://example.test/v)\n\n`
    + `[Détails](${document})\n\nOpen the [report](${document}) here.\n\n![Pixel](https://tracker.test/x.png)`
  const resolved = {
    pictures: new Map([[picture, { src: `${API}/image`, width: 1200, height: 900 }],
      [picture + '#play', { src: 'cid:play@nessie', width: 200, height: 100 }]]),
    documents: new Map([[document, target]]),
  }
  const rendered = renderEmailBody(body, 'markdown', resolved)
  assert.equal(rendered.text, `[${textLabel}]\n\nVidéo: <https://example.test/v>\n\nDétails: <${PUBLIC}>`
    + `\n\nOpen the report: <${PUBLIC}> here.\n\nPixel: <https://tracker.test/x.png>`)
  assert.match(rendered.html!, /width="600" height="450"/)
  assert.match(rendered.html!, /alt="Česky &quot;fotka&quot; &lt;图&gt; \[日本語\] \*étoile\*"/u)
  assert.match(rendered.html!, /href="https:\/\/example.test\/v"[^>]*><img src="cid:play@nessie"/)
  assert.match(rendered.html!, /<strong>PDF<\/strong>.*75 KB.*>Open<\/a>/)
  assert.match(rendered.html!, /<p>Open the <a .*?>report<\/a> here\.<\/p>/)
  assert.match(rendered.html!, /href="https:\/\/tracker.test\/x.png"[^>]*>Pixel<\/a>/)
  assert.equal((rendered.html!.match(/<img /g) ?? []).length, 2)
})

test('a replay of a pre-media email compares against its original text rendering', () => {
  const body = `![Badge](${picture})`
  const oldText = renderEmailBody(body, 'markdown', false).text
  assert.equal(isStoredBodyOf(oldText, body, false), true)
  assert.notEqual(renderEmailBody(body).text, oldText)
})

test('a linked remote picture keeps the author’s destination without embedding the picture', () => {
  const rendered = renderEmailBody('[![Photo](https://cdn.example.test/p.png)](https://site.example.test/page)')
  assert.equal(rendered.text, 'Photo: <https://site.example.test/page>')
  assert.match(rendered.html!, /href="https:\/\/site.example.test\/page"/)
  assert.doesNotMatch(rendered.html!, /<img/)
})

test('a picture can open a shared document without exposing its internal URL', () => {
  const rendered = renderEmailBody(`[![Report cover](${picture})](${document})`, 'markdown', {
    pictures: new Map([[picture, { src: API + '/cover', width: 180, height: 120 }]]),
    documents: new Map([[document, target]]),
  })
  assert.equal(rendered.text, `Report cover: <${PUBLIC}>`)
  assert.ok(rendered.html?.includes(`href="${PUBLIC}"`))
  assert.ok(!rendered.html?.includes(document))
})

test('send resolution refuses unsafe picture targets, over-limit bodies and missing rows', async () => {
  const db = { emailBodyImage: { findMany: async () => [] } } as unknown as PrismaClient
  const resolve = (body: string) => resolveEmailBodyMedia(db, {
    organizationId: ORG, publicApiOrigin: API, body, authority: async () => true,
  })
  await assert.rejects(resolve(`[![Badge](${picture})](javascript:alert%281%29)`),
    (error) => error instanceof EmailMediaError && error.refusals[0]?.code === 'EMAIL_PICTURE_UNSUPPORTED')
  await assert.rejects(resolve(Array(EMAIL_MEDIA_LIMITS.pictures + 1).fill(`![Badge](${picture})`).join('\n')),
    (error) => error instanceof EmailMediaError && error.refusals[0]?.code === 'EMAIL_MEDIA_LIMIT')
  await assert.rejects(resolve(Array(EMAIL_MEDIA_LIMITS.documents + 1).fill(`[Report](${document})`).join('\n')),
    (error) => error instanceof EmailMediaError && error.refusals[0]?.pageId === PAGE)
  await assert.rejects(resolve(`![Badge](${picture})\n\n[Report](${document})`),
    (error) => error instanceof EmailMediaError
      && error.refusals.map(({ code }) => code).join(',') === 'EMAIL_PICTURE_UNAVAILABLE,EMAIL_DOCUMENT_UNAVAILABLE')
})

test('the draft check reads picture permission, stored type, size and the message limit', async () => {
  const actorContext: AuthorizedActionContext = { actor: { actorType: 'user', actorId: USER },
    tenant: { organizationId: ORG, teamId: TEAM }, actionContext: { requestId: 'check-email' } }
  const checks = new Map([[SOURCE, { mime: 'image/svg+xml', sizeBytes: 256n }],
    [RENDITION, { mime: 'image/gif', sizeBytes: BigInt(EMAIL_MEDIA_LIMITS.animatedGifBytes + 1) }]])
  const body = ['![Vector](' + picture + ')', `![Large GIF](/api/attachments/${RENDITION})`,
    `![Unavailable](/api/attachments/${USER})`].join('\n\n')
  const input = { organizationId: ORG, teamId: TEAM, actor: { kind: 'person' as const, actorContext } }
  const deps = { db: {} as PrismaClient, readPicture: async (id: string) => checks.get(id) ?? null }
  assert.deepEqual(await checkEmailBodyMedia(deps, { ...input, body }), { documents: [], refusals: [
    { code: 'EMAIL_PICTURE_UNSUPPORTED', attachmentId: SOURCE, title: 'Vector' },
    { code: 'EMAIL_PICTURE_TOO_LARGE', attachmentId: RENDITION, title: 'Large GIF' },
    { code: 'EMAIL_PICTURE_UNAVAILABLE', attachmentId: USER, title: 'Unavailable' },
  ] })
  const excessive = Array(EMAIL_MEDIA_LIMITS.pictures + 1).fill(`![Badge](${picture})`).join('\n')
  assert.ok((await checkEmailBodyMedia(deps, { ...input, body: excessive })).refusals.some(
    ({ code }) => code === 'EMAIL_MEDIA_LIMIT'))
})

test('prepare authorizes the source, stores one rendition, verifies its public copy and requires a person to share', async () => {
  type Row = { id: string; sourceAttachmentId: string; variant: string; publicKey: string | null;
    width: number; height: number; mime: string; sizeBytes: number; renditionAttachmentId: string }
  const published: string[] = []
  const verified: string[] = []
  const unpublished: string[] = []
  const deleted: string[] = []
  let stores = 0
  let storedBytes = 0
  let publicReadable = false
  const rows: Row[] = []
  let active = false
  const requests: AuthorizedActionContext[] = []
  const actorContext: AuthorizedActionContext = { actor: { actorId: USER, actorType: 'user' },
    tenant: { organizationId: ORG, teamId: TEAM }, actionContext: { requestId: 'send-email' } }
  const db = {
    emailBodyImage: {
      findUnique: async () => rows[0] ?? null,
      create: async ({ data }: { data: Row }) => {
        assert.ok(data.publicKey)
        assert.ok(verified.includes(data.publicKey))
        if (rows.length) throw new Prisma.PrismaClientKnownRequestError('Duplicate rendition', {
          code: 'P2002', clientVersion: 'fixture',
        })
        rows.push(data)
      },
      findMany: async () => rows.map((row) => ({ ...row, renditionAttachment: { organizationId: ORG,
        mime: row.mime, sizeBytes: BigInt(row.sizeBytes) } })),
    },
    knowledgePage: { findMany: async () => [{ id: PAGE, spaceId: SPACE }] },
  } as unknown as PrismaClient
  const links: EmailDocumentLinks = {
    describe: async (_db, request) => {
      assert.equal('actorContext' in request && request.actorContext, actorContext)
      return new Map([[PAGE, { title: 'Report', state: active ? 'shared' : 'willShare' }]])
    },
    ensureForPerson: async (input) => {
      assert.equal(input.actorContext, actorContext)
      assert.equal(input.userId, USER)
      assert.equal(input.organizationId, ORG)
      assert.equal(input.teamId, TEAM)
      requests.push(input.actorContext)
      active = true
      return { ok: true, target }
    },
    findActive: async () => active ? new Map([[PAGE, target]]) : new Map(),
  }
  const files: EmailPicturePublishDeps['files'] = {
    openStream: async () => ({ attachment: { mime: 'image/png', sizeBytes: BigInt(PNG.length) } as Attachment,
      stream: Readable.from([PNG]) }),
    store: async ({ body, mime }) => {
      const chunks: Buffer[] = []
      for await (const chunk of body) chunks.push(chunk as Buffer)
      const bytesWritten = Buffer.concat(chunks).length
      const id = ++stores === 2 ? RENDITION : randomUUID()
      const attachment = { id, mime, sizeBytes: BigInt(bytesWritten) } as Attachment
      storedBytes = bytesWritten
      return { attachment, bytesWritten }
    },
    publishPublicObject: async (_attachmentId, _organizationId, publicKey) => {
      published.push(publicKey)
      return { publicKey, bytesWritten: storedBytes } as never
    },
    unpublishPublicObject: async (key) => { unpublished.push(key) },
    delete: async (id) => { deleted.push(id); return true },
  }
  const body = `![Badge](${picture})\n\n[Report](${document})`
  const input = { organizationId: ORG, teamId: TEAM, body, actor: { kind: 'existing-links' as const, userId: USER } }
  const readPicture = async () => ({ mime: 'image/png', sizeBytes: BigInt(PNG.length) })
  const deps = { db, files, documentLinks: links, readPicture, publicAssetUrl: ASSET_BASE,
    logger: { warn: () => undefined },
    probe: async (url: string) => {
      if (publicReadable) verified.push(url.slice(ASSET_BASE.length + 1))
      return { status: publicReadable ? 200 : 403, contentType: 'image/png', bytes: storedBytes }
    } }
  const failed = await prepareEmailBodyMedia(deps, { ...input, body: `![Badge](${picture})` })
  assert.equal(failed.ok, false)
  assert.equal(rows.length, 0)
  assert.equal(deleted.length, 1)
  publicReadable = true
  assert.deepEqual(await prepareEmailBodyMedia(deps, input),
    { ok: false, refusals: [{ code: 'EMAIL_DOCUMENT_NOT_SHARED', pageId: PAGE, title: 'Report' }] })
  assert.equal(rows.length, 0)
  const pictureOnly = { ...input, body: `![Badge](${picture})` }
  const concurrent = await Promise.all([prepareEmailBodyMedia(deps, pictureOnly), prepareEmailBodyMedia(deps, pictureOnly)])
  assert.deepEqual(concurrent, [{ ok: true }, { ok: true }])
  assert.deepEqual(requests, [])
  assert.deepEqual(await prepareEmailBodyMedia(deps, { ...input, actor: { kind: 'person', actorContext } }),
    { ok: true })
  assert.deepEqual(requests, [actorContext])
  assert.deepEqual(await prepareEmailBodyMedia(deps, input), { ok: true })
  assert.deepEqual(requests, [actorContext])
  assert.equal(rows.length, 1)
  assert.match(rows[0]!.publicKey!, new RegExp(`^public/email-media/${ORG}/[a-f0-9-]+\\.png$`))
  assert.equal(deleted.length, 2)
  assert.ok(!deleted.includes(rows[0]!.renditionAttachmentId))
  assert.ok(!unpublished.includes(rows[0]!.publicKey!))
  assert.ok(published.includes(rows[0]!.publicKey!))
  const resolution = { ...input, documentLinks: links, publicApiOrigin: API, publicAssetUrl: ASSET_BASE }
  const resolved = await resolveEmailBodyMedia(db, { ...resolution, authority: async (id) => id === SOURCE })
  assert.equal(resolved?.pictures.get(picture)?.src, ASSET_BASE + '/' + rows[0]!.publicKey)
  await assert.rejects(resolveEmailBodyMedia(db, { ...resolution, authority: async () => false }), EmailMediaError)
  assert.equal(resolved?.documents.get(document)?.url, PUBLIC)
  assert.equal((await prepareEmailBodyMedia({ ...deps, readPicture: async () => null }, input)).ok, false)
})

test('the inline budget spends on the signature, then body pictures in order', async () => {
  const signature = { attachmentId: USER, cid: `sig-${USER}@nessie`, sizeBytes: 512 * 1024, mime: 'image/png' }
  const one = { attachmentId: RENDITION, cid: emailBodyContentId(RENDITION), sizeBytes: 400 * 1024, mime: 'image/png' }
  const two = { attachmentId: TEAM, cid: emailBodyContentId(TEAM), sizeBytes: 200 * 1024, mime: 'image/png' }
  const body = `![One](${picture})\n\n![Two](${picture}#play)`
  const db = { emailBodyImage: { findMany: async () => [one, two].map((image, index) => ({
    id: index === 0 ? 'one' : 'two', publicKey: index === 0 ? 'one' : 'two',
    sourceAttachmentId: SOURCE, variant: index === 0 ? 'plain' : 'play',
    renditionAttachmentId: image.attachmentId, mime: image.mime, sizeBytes: image.sizeBytes,
    width: 180, height: 120, renditionAttachment: { organizationId: ORG, mime: image.mime, sizeBytes: image.sizeBytes },
  })) } } as unknown as PrismaClient
  const media = await resolveEmailBodyMedia(db, { organizationId: ORG, body, publicAssetUrl: API,
    authority: async () => true })
  const mail = appendEmailSignature(body,
    { text: 'Ada', html: `<img src="cid:${signature.cid}">`, inlineImages: [signature] }, 'markdown', media)
  assert.deepEqual(mail.inlineImages, [signature, one])
  assert.ok(mail.html?.includes(`src="cid:${one.cid}"`))
  assert.ok(mail.html?.includes(`src="${API}/two"`))
})

test('the inline loader verifies rendition ownership, metadata and the exact cid in HTML', async () => {
  const image = { attachmentId: RENDITION, cid: emailBodyContentId(RENDITION), mime: 'image/png', sizeBytes: PNG.length }
  const input = { organizationId: ORG, html: `<img src="cid:${image.cid}">`, images: [image] }
  const files = { openStream: async () => ({ stream: Readable.from([PNG]),
    attachment: { filename: 'picture.png', mime: image.mime, sizeBytes: BigInt(image.sizeBytes) } as Attachment }) }
  const db = { emailBodyImage: { findFirst: async ({ where }: { where: Record<string, unknown> }) => {
    assert.equal(where.renditionAttachmentId, RENDITION)
    assert.equal(where.organizationId, ORG)
    return { id: SOURCE }
  } } } as never
  await assert.rejects(loadSignatureInlineImages(files, input), SignatureInlineImageError)
  await assert.rejects(loadSignatureInlineImages(files, { ...input, db, html: `<a href="cid:${image.cid}">A</a>` }),
    SignatureInlineImageError)
  assert.deepEqual((await loadSignatureInlineImages(files, { ...input, db }))[0]?.content, PNG)
  assert.equal((await renderEmailPicture(PNG, 'image/png', true))?.width, 1)
})
