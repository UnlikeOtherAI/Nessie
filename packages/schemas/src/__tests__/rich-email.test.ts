import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_DOCUMENT_PUBLIC_LINKS_SETTING,
  DEFAULT_SIGNATURE_DESIGN,
  DOCUMENT_PUBLIC_LINK_PATHS,
  DocumentPublicLinkListItemSchema,
  DocumentPublicLinkReadSchema,
  DocumentPublicLinkSchema,
  DocumentPublicLinksSettingSchema,
  EMAIL_MEDIA_LIMITS,
  EmailInlineImageSchema,
  EmailInlineImagesSchema,
  EmailLinkPreviewRequestSchema,
  EmailLinkPreviewSchema,
  EmailMediaRefusalSchema,
  SharedDocumentViewSchema,
  SignatureDesignSchema,
  SignatureInlineImageSchema,
  SignatureInlineImagesSchema,
  SignatureOverviewSchema,
  UpdateSignatureTemplateBodySchema,
  formatEmailDocumentAddress,
  formatEmailPictureSource,
  parseEmailDocumentAddress,
  parseEmailPictureSource,
} from '../index.js'

const attachmentId = '107d14fe-10ad-4cac-9da8-d7ac75deccfa'
const spaceId = '49eedd23-a72d-49ff-9f83-82a1a039427b'
const pageId = '18a9d68f-2668-40ac-949f-bf518fc2e50f'
const timestamp = '2026-11-21T10:00:00.000Z'

test('picture sources round-trip and uppercase UUIDs normalize to lowercase', () => {
  const path = `/api/attachments/${attachmentId}`
  for (const variant of ['plain', 'play'] as const) {
    const suffix = variant === 'play' ? '#play' : ''
    const source = { attachmentId, variant }
    assert.equal(formatEmailPictureSource(source), path + suffix)
    assert.deepEqual(parseEmailPictureSource(path + suffix), source)
    assert.deepEqual(parseEmailPictureSource(`/api/attachments/${attachmentId.toUpperCase()}${suffix}`), source)
    assert.equal(formatEmailPictureSource({ ...source, attachmentId: attachmentId.toUpperCase() }), path + suffix)
  }
  for (const src of [
    `${path}#other`, `${path}#PLAY`, `${path}?x=1`, `${path}\n`, `${path}/`, `https://nessie.example${path}`,
    '/api/attachments/invalid', `/api/attachments/${'-'.repeat(36)}`, `/API/attachments/${attachmentId}`,
  ]) {
    assert.equal(parseEmailPictureSource(src), null, src)
  }
})

test('document addresses round-trip only as relative document paths', () => {
  const address = { spaceId, pageId }
  const path = `/documents/${spaceId}/${pageId}`
  assert.equal(formatEmailDocumentAddress(address), path)
  assert.deepEqual(parseEmailDocumentAddress(path), address)
  for (const href of [
    `https://nessie.example${path}`, `//nessie.example${path}`, `${path}#heading`, `${path}?x=1`, `${path}/`,
    `/documents/${spaceId}/invalid`, `/documents/${pageId}`,
  ]) {
    assert.equal(parseEmailDocumentAddress(href), null, href)
  }
})

test('inline pictures accept both Content-ID kinds and preserve the signature aliases', () => {
  const signature = { cid: `sig-${attachmentId}@nessie`, attachmentId, mime: 'image/png', sizeBytes: 1024 }
  const picture = { ...signature, cid: `img-${attachmentId}@nessie` }
  assert.deepEqual(EmailInlineImagesSchema.parse([signature, picture]), [signature, picture])
  assert.deepEqual(SignatureInlineImageSchema.parse(signature), signature)
  assert.equal(SignatureInlineImageSchema, EmailInlineImageSchema)
  assert.equal(SignatureInlineImagesSchema, EmailInlineImagesSchema)
  assert.equal(EmailInlineImageSchema.safeParse({ ...signature, cid: `other-${attachmentId}@nessie` }).success, false)
  assert.equal(EmailInlineImageSchema.safeParse({ ...picture, sizeBytes: 0 }).success, false)
  assert.equal(EmailInlineImagesSchema.safeParse([]).success, false)
  assert.equal(EmailInlineImagesSchema.safeParse(Array(21).fill(signature)).success, false)
})

test('signature design validates defaults, dimensions, text and links', () => {
  assert.deepEqual(SignatureDesignSchema.parse(DEFAULT_SIGNATURE_DESIGN), {
    layout: 'stacked', logo: null, accentColor: null, divider: false, banner: null, smallPrint: '',
  })
  const design = {
    ...DEFAULT_SIGNATURE_DESIGN,
    layout: 'sideBySide',
    logo: { attachmentId, width: 24, link: 'mailto:team@example.com' },
    accentColor: '#12abEF',
    divider: true,
    banner: {
      attachmentId,
      description: 'x'.repeat(EMAIL_MEDIA_LIMITS.descriptionCharacters),
      link: 'tel:+12025550123',
    },
    smallPrint: 'x'.repeat(2000),
  }
  assert.deepEqual(SignatureDesignSchema.parse(design), design)
  const linkPrefix = 'https://example.com/'
  const longLink = linkPrefix + 'x'.repeat(EMAIL_MEDIA_LIMITS.linkCharacters - linkPrefix.length)
  const widestLogo = { ...design.logo, width: 300, link: longLink }
  assert.ok(SignatureDesignSchema.safeParse({ ...design, logo: widestLogo }).success)
  for (const invalid of [
    { logo: { ...design.logo, width: 23 } },
    { logo: { ...design.logo, width: 301 } },
    { logo: { ...design.logo, width: 24.5 } },
    { accentColor: '#123' },
    { accentColor: '#abcdeg' },
    { banner: { ...design.banner, description: design.banner.description + 'x' } },
    { banner: { ...design.banner, link: longLink + 'x' } },
    { banner: { ...design.banner, link: 'javascript:alert(1)' } },
    { banner: { ...design.banner, link: '/documents/local' } },
    { smallPrint: design.smallPrint + 'x' },
  ]) {
    assert.equal(SignatureDesignSchema.safeParse({ ...design, ...invalid }).success, false)
  }
})

test('signature writes accept older bodies, and reads require the design, address default and nullable coverage', () => {
  const write = { bodyMarkdown: 'Regards', design: null, applyToAll: false }
  const overview = { template: { ...write, updatedAt: null }, fields: [], canManage: true,
    coverage: { addresses: 1, signing: 0 } }
  assert.deepEqual(UpdateSignatureTemplateBodySchema.parse(write), write)
  assert.ok(UpdateSignatureTemplateBodySchema.safeParse({ ...write, design: DEFAULT_SIGNATURE_DESIGN }).success)
  assert.deepEqual(UpdateSignatureTemplateBodySchema.parse({ bodyMarkdown: 'Regards' }), { bodyMarkdown: 'Regards' })
  assert.deepEqual(SignatureOverviewSchema.parse(overview), overview)
  assert.equal(SignatureOverviewSchema.parse({ ...overview, coverage: null }).coverage, null)
  const withoutDesign = { ...overview, template: { ...overview.template, design: undefined } }
  const withoutDefault = { ...overview, template: { ...overview.template, applyToAll: undefined } }
  assert.equal(SignatureOverviewSchema.safeParse(withoutDesign).success, false)
  assert.equal(SignatureOverviewSchema.safeParse(withoutDefault).success, false)
  assert.equal(SignatureOverviewSchema.safeParse({ ...overview, coverage: undefined }).success, false)
  const invalidCoverage = SignatureOverviewSchema.safeParse({ ...overview, coverage: { addresses: 1, signing: -1 } })
  assert.equal(invalidCoverage.success, false)
})

test('public link reads and settings rows carry the sharing actor and time', () => {
  const link = {
    pageId, url: 'https://nessie.example/shared/token', createdAt: timestamp, createdByUserId: attachmentId,
  }
  assert.deepEqual(DocumentPublicLinkSchema.parse(link), link)
  assert.equal(DocumentPublicLinkSchema.safeParse({ ...link, url: '/shared/token' }).success, false)
  assert.deepEqual(DocumentPublicLinkReadSchema.parse({ link, canManage: true, blockedBy: null }).link, link)
  for (const blockedBy of ['policy', 'kind', 'sensitivity']) {
    assert.ok(DocumentPublicLinkReadSchema.safeParse({ link: null, canManage: false, blockedBy }).success)
  }
  assert.equal(DocumentPublicLinkReadSchema.safeParse({ link: null, canManage: false, blockedBy: 'unknown' }).success,
    false)
  const entry = { pageId, spaceId, title: 'Price list', createdAt: timestamp, createdByUserId: attachmentId }
  for (const notOpening of [null, 'policy', 'sensitivity', 'owner']) {
    const row = { ...entry, opens: notOpening === null, notOpening }
    assert.deepEqual(DocumentPublicLinkListItemSchema.parse(row), row)
  }
  assert.equal(DocumentPublicLinkListItemSchema.safeParse({ ...entry, opens: true, notOpening: null,
    spaceId: '' }).success, false)
  assert.equal(DocumentPublicLinksSettingSchema.parse(DEFAULT_DOCUMENT_PUBLIC_LINKS_SETTING), 'allowed')
  assert.equal(DocumentPublicLinksSettingSchema.parse('off'), 'off')
  assert.equal(DocumentPublicLinksSettingSchema.safeParse(true).success, false)
})

test('public document views validate viewer and byte size, and paths share the token', () => {
  const document = {
    title: 'Price list', kind: 'document', viewer: 'markdown', mime: null, sizeBytes: null,
    organizationName: null, updatedAt: timestamp,
  }
  assert.deepEqual(SharedDocumentViewSchema.parse(document), document)
  for (const viewer of ['html', 'pdf', 'image', 'video', 'audio', 'download']) {
    assert.ok(SharedDocumentViewSchema.safeParse({
      ...document, kind: 'file', viewer, mime: 'application/octet-stream', sizeBytes: '9223372036854775807',
    }).success)
  }
  assert.equal(SharedDocumentViewSchema.safeParse({ ...document, viewer: 'spreadsheet' }).success, false)
  assert.equal(SharedDocumentViewSchema.safeParse({ ...document, sizeBytes: '-1' }).success, false)
  assert.equal(DOCUMENT_PUBLIC_LINK_PATHS.page('token'), '/shared/token')
  assert.equal(DOCUMENT_PUBLIC_LINK_PATHS.api('token'), '/api/shared-documents/token')
  assert.equal(DOCUMENT_PUBLIC_LINK_PATHS.api('token', 'localhost:5643'),
    '/api/shared-documents/token?host=localhost%3A5643')
  assert.equal(DOCUMENT_PUBLIC_LINK_PATHS.content('token'), '/api/shared-documents/token/content')
  assert.equal(DOCUMENT_PUBLIC_LINK_PATHS.attachment('token', attachmentId),
    `/api/shared-documents/token/attachments/${attachmentId}`)
})

test('media refusals identify one reference and link previews use web URLs', () => {
  const refusal = { code: 'EMAIL_PICTURE_UNAVAILABLE', attachmentId }
  assert.deepEqual(EmailMediaRefusalSchema.parse(refusal), refusal)
  const unshared = { code: 'EMAIL_DOCUMENT_NOT_SHARED', pageId, title: 'Price list' }
  assert.ok(EmailMediaRefusalSchema.safeParse(unshared).success)
  assert.equal(EmailMediaRefusalSchema.safeParse({ ...refusal, pageId }).success, false)
  assert.equal(EmailMediaRefusalSchema.safeParse({ code: refusal.code }).success, false)
  assert.ok(EmailLinkPreviewRequestSchema.safeParse({ url: 'https://video.example/watch' }).success)
  assert.equal(EmailLinkPreviewRequestSchema.safeParse({ url: 'mailto:team@example.com' }).success, false)
  assert.deepEqual(EmailLinkPreviewSchema.parse({ attachmentId, title: null }), { attachmentId, title: null })
})
