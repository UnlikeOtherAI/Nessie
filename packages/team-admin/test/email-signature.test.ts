import assert from 'node:assert/strict'
import test from 'node:test'

import { DEFAULT_MAILBOX_SIGNATURE_SETTINGS } from '@nessie/schemas'

import {
  appendEmailSignature,
  DEFAULT_AGENT_SIGNATURE_SUBTITLE,
  renderEmailSignature,
  resolveEmailSignature,
  SIGNATURE_INLINE_IMAGE_MAX_BYTES,
  SIGNATURE_INLINE_TOTAL_MAX_BYTES,
  signatureTemplateAttachmentIds,
  type PublishedSignatureImage,
  substituteSignatureFields,
} from '../src/email-signature.js'
import { signaturePersonName } from '../src/signature-person-name.js'

/*
 * The company signature renderer (docs/standards/email-signatures.md), with no
 * database: merge-field substitution, whole-line dropping, picture rewriting,
 * the agent identity mapping and the appended message.
 */

const ORIGIN = 'https://api.nessie.test'
const IMAGE = '11111111-2222-4333-8444-555555555555'
const render = (bodyMarkdown: string, values: Record<string, string>,
  images = new Map<string, PublishedSignatureImage>()) =>
  renderEmailSignature({ bodyMarkdown, values, publishedImages: images, publicApiOrigin: ORIGIN })
/** A published picture too big to ride inline, so it renders as its public link. */
const linked = (imageId: string): PublishedSignatureImage =>
  ({ imageId, mime: 'image/png', sizeBytes: SIGNATURE_INLINE_IMAGE_MAX_BYTES + 1 })
const small = (imageId: string, sizeBytes = 2048, mime = 'image/png'): PublishedSignatureImage =>
  ({ imageId, mime, sizeBytes })

test('substitutes merge fields and drops a line whose every field is empty', () => {
  const out = substituteSignatureFields('**{FULL_NAME}**\n{POSITION}\nTel: {PHONE}\nMobile: {PHONE} / {MOBILE}\nAcme Ltd',
    { FULL_NAME: 'Ada Lovelace', POSITION: '', PHONE: '  ', MOBILE: '+44 1' })
  assert.equal(out, '**Ada Lovelace**\nMobile:  / \\+44 1\nAcme Ltd')
})

test('the editor\'s escaped merge fields substitute like plain ones', () => {
  const tiptap = 'Kind regards,\n\n**\\{FULL\\_NAME\\}**\n\\{POSITION\\}\nTel: \\{PHONE\\}'
  const rendered = render(tiptap, { FULL_NAME: 'Ada Lovelace', POSITION: 'Analyst' })
  assert.ok(rendered)
  assert.equal(rendered.text, 'Kind regards,\n\nAda Lovelace\nAnalyst')
  assert.match(rendered.html, /<strong>Ada Lovelace<\/strong>/)
  assert.doesNotMatch(rendered.html, /FULL|Tel:/)
})

test('values never become Markdown', () => {
  const rendered = render('{POSITION}', { POSITION: '[click](javascript:alert(1)) *bold* <b>x</b>' })
  assert.ok(rendered)
  assert.doesNotMatch(rendered.html, /<a\b|<strong>|<em>|<b>/)
  assert.match(rendered.text, /\[click\]\(javascript:alert\(1\)\) \*bold\* <b>x<\/b>/)
})

test('an empty template, or one whose every line dropped, renders nothing', () => {
  assert.equal(render('', { FULL_NAME: 'Ada' }), null)
  assert.equal(render('   \n ', { FULL_NAME: 'Ada' }), null)
  assert.equal(render('{PHONE}\n{POSITION}', {}), null)
})

test('renders HTML and a plain-text fallback, line breaks kept', () => {
  const rendered = render('**{FULL_NAME}**\n{POSITION}\n[Acme](https://acme.test)', {
    FULL_NAME: 'Ada Lovelace', POSITION: 'Analyst',
  })
  assert.ok(rendered)
  assert.match(rendered.html, /<strong>Ada Lovelace<\/strong><br \/>/)
  assert.match(rendered.html, /href="https:\/\/acme\.test"/)
  assert.equal(rendered.text, 'Ada Lovelace\nAnalyst\nAcme <https://acme.test>')
})

test('large published pictures move to their public address; unpublished ones are left out', () => {
  const md = `![Logo](/api/attachments/${IMAGE})\n![Other](/api/attachments/${IMAGE.replace('1111', '9999')})\n{FULL_NAME}`
  assert.deepEqual(signatureTemplateAttachmentIds(md), [IMAGE, IMAGE.replace('1111', '9999')])
  const rendered = render(md, { FULL_NAME: 'Ada' }, new Map([[IMAGE, linked('public-id')]]))
  assert.ok(rendered)
  assert.match(rendered.html, new RegExp(`<img src="${ORIGIN}/api/email-signature/images/public-id" alt="Logo"`))
  assert.doesNotMatch(rendered.html, /\/api\/attachments\//)
  assert.doesNotMatch(rendered.html, /Other|data-blocked-src/)
  assert.match(rendered.text, /^Logo/)
  assert.deepEqual(rendered.inlineImages, [])
})

const ids = ['a', 'b', 'c', 'd'].map((digit) => `${digit.repeat(8)}-2222-4333-8444-555555555555`)
const pictures = (count: number) => ids.slice(0, count).map((id, index) => `![P${index}](/api/attachments/${id})`)
  .join(' ')

test('a small published picture rides inline by cid, listed with its attachment', () => {
  const rendered = render(`${pictures(1)}\n{FULL_NAME}`, { FULL_NAME: 'Ada' }, new Map([[ids[0]!, small('pub-a')]]))
  assert.ok(rendered)
  assert.match(rendered.html, new RegExp(`<img src="cid:sig-${ids[0]}@nessie" alt="P0"`))
  assert.doesNotMatch(rendered.html, /data:|\/api\/email-signature\/images\//)
  assert.deepEqual(rendered.inlineImages, [{ cid: `sig-${ids[0]}@nessie`, attachmentId: ids[0], mime: 'image/png',
    sizeBytes: 2048 }])
})

test('a picture over the per-image limit stays a link beside an inline one', () => {
  const rendered = render(pictures(2), {}, new Map([[ids[0]!, small('pub-a', SIGNATURE_INLINE_IMAGE_MAX_BYTES)],
    [ids[1]!, linked('pub-b')]]))
  assert.ok(rendered)
  assert.match(rendered.html, new RegExp(`src="cid:sig-${ids[0]}@nessie"`))
  assert.match(rendered.html, new RegExp(`src="${ORIGIN}/api/email-signature/images/pub-b"`))
  assert.deepEqual(rendered.inlineImages.map((image) => image.attachmentId), [ids[0]])
})

test('the email budget is spent in template order; a picture that would overflow it stays a link', () => {
  const half = SIGNATURE_INLINE_TOTAL_MAX_BYTES / 2
  const rendered = render(pictures(4), {}, new Map([[ids[0]!, small('pub-a', half - 10)],
    [ids[1]!, small('pub-b', half - 10)], [ids[2]!, small('pub-c', 100)], [ids[3]!, small('pub-d', 30)]]))
  assert.ok(rendered)
  // a + b leave 20 bytes: c (100) overflows and links, d (30) still overflows and links.
  assert.deepEqual(rendered.inlineImages.map((image) => image.attachmentId), [ids[0], ids[1]])
  assert.match(rendered.html, new RegExp(`src="${ORIGIN}/api/email-signature/images/pub-c"`))
  assert.match(rendered.html, new RegExp(`src="${ORIGIN}/api/email-signature/images/pub-d"`))
  const fits = render(pictures(4), {}, new Map([[ids[0]!, small('pub-a', half - 10)],
    [ids[1]!, small('pub-b', half - 10)], [ids[2]!, small('pub-c', 100)], [ids[3]!, small('pub-d', 20)]]))
  assert.deepEqual(fits?.inlineImages.map((image) => image.attachmentId), [ids[0], ids[1], ids[3]])
})

test('a picture shown twice rides once and counts once', () => {
  const md = `![A](/api/attachments/${ids[0]}) ![A again](/api/attachments/${ids[0]}) ![B](/api/attachments/${ids[1]})`
  // A and B together are exactly the email budget, so B fits only if A's second showing costs nothing.
  const rendered = render(md, {}, new Map([[ids[0]!, small('pub-a', SIGNATURE_INLINE_IMAGE_MAX_BYTES)],
    [ids[1]!, small('pub-b', SIGNATURE_INLINE_TOTAL_MAX_BYTES - SIGNATURE_INLINE_IMAGE_MAX_BYTES)]]))
  assert.ok(rendered)
  assert.equal(rendered.html.match(new RegExp(`cid:sig-${ids[0]}@nessie`, 'g'))?.length, 2)
  assert.deepEqual(rendered.inlineImages.map((image) => image.attachmentId), [ids[0], ids[1]])
})

test('the appended message carries the inline list only when there is one', () => {
  assert.equal('inlineImages' in appendEmailSignature('Hi', { html: '<p>Ada</p>', text: 'Ada', inlineImages: [] }),
    false)
  const image = { cid: `sig-${ids[0]}@nessie`, attachmentId: ids[0]!, mime: 'image/png', sizeBytes: 1 }
  assert.deepEqual(appendEmailSignature('Hi', { html: '<p>Ada</p>', text: 'Ada', inlineImages: [image] })
    .inlineImages, [image])
})

test('the appended message carries a -- delimiter in text and escaped body HTML', () => {
  const signature = { html: '<p>Ada</p>', text: 'Ada', inlineImages: [] }
  assert.deepEqual(appendEmailSignature('Hello', null), { text: 'Hello' })
  const signed = appendEmailSignature('Hi <there>\nBye\n\n', signature)
  assert.equal(signed.text, 'Hi <there>\nBye\n\n-- \nAda')
  assert.match(signed.html ?? '', /Hi &lt;there&gt;<br>\nBye/)
  assert.match(signed.html ?? '', /<div class="nessie-email-signature"><p>Ada<\/p><\/div>$/)
})

// A minimal stand-in for the four reads `resolveEmailSignature` makes.
const fakeDb = (input: { template: string; members?: Record<string, string>; externalOrgId?: string | null;
  values?: Array<{ userId: string; key: string; value: string }> }) => ({
  emailSignatureTemplate: { findUnique: async () => ({ bodyMarkdown: input.template }) },
  emailSignatureImage: { findMany: async () => [] },
  organizationMember: { findFirst: async ({ where }: { where: { userId: string } }) => {
    const name = input.members?.[where.userId]
    return name ? { organization: { externalOrgId: input.externalOrgId ?? null },
      user: { displayName: name } } : null
  } },
  emailSignatureValue: { findMany: async ({ where }: { where: { userId: string } }) =>
    (input.values ?? []).filter((row) => row.userId === where.userId)
      .map((row) => ({ value: row.value, field: { key: row.key } })) },
}) as unknown as Parameters<typeof resolveEmailSignature>[0]

const TEMPLATE = '{FULL_NAME}\n{POSITION}\n{PHONE}\n{EMAIL}'

test('a person signs with their own values and the sending address', async () => {
  const db = fakeDb({ template: TEMPLATE, members: { u1: 'Ada Lovelace' },
    values: [{ userId: 'u1', key: 'POSITION', value: 'Analyst' }] })
  const rendered = await resolveEmailSignature(db, { organizationId: 'o', publicApiOrigin: ORIGIN,
    sender: { kind: 'user', userId: 'u1', address: 'ada@acme.test' } })
  assert.equal(rendered?.text, 'Ada Lovelace\nAnalyst\nada@acme.test')
})

test('a UOA-bound sender never signs with a stored profile name', async () => {
  const db = fakeDb({ template: TEMPLATE, externalOrgId: 'uoa-org',
    members: { u1: 'Stale local name' }, values: [{ userId: 'u1', key: 'POSITION', value: 'Analyst' }] })
  const rendered = await resolveEmailSignature(db, { organizationId: 'o', publicApiOrigin: ORIGIN,
    sender: { kind: 'user', userId: 'u1', address: 'ada@acme.test' }, personName: async () => null })
  assert.equal(rendered?.text, 'Analyst\nada@acme.test')
})

test('a UOA-bound sender signs with the live name, never the stored one', async () => {
  const db = fakeDb({ template: TEMPLATE, externalOrgId: 'uoa-org', members: { u1: 'Stale local name' } })
  const asked: string[] = []
  const rendered = await resolveEmailSignature(db, { organizationId: 'o', publicApiOrigin: ORIGIN,
    sender: { kind: 'user', userId: 'u1', address: 'ada@acme.test' },
    personName: async (userId) => { asked.push(userId); return 'Ada Lovelace' } })
  assert.equal(rendered?.text, 'Ada Lovelace\nada@acme.test')
  assert.deepEqual(asked, ['u1'])
  const unnamed = await resolveEmailSignature(db, { organizationId: 'o', publicApiOrigin: ORIGIN,
    sender: { kind: 'user', userId: 'u1', address: 'ada@acme.test' }, personName: async () => null })
  assert.equal(unnamed?.text, 'ada@acme.test')
})

test('an agent signing as a person of a UOA-bound organisation shows their live name', async () => {
  const db = fakeDb({ template: TEMPLATE, externalOrgId: 'uoa-org', members: { u1: 'Stale local name' } })
  const rendered = await resolveEmailSignature(db, { organizationId: 'o', publicApiOrigin: ORIGIN,
    sender: { kind: 'agent', agentId: 'a', displayName: 'Scout', address: 'scout@acme.test',
      settings: { ...DEFAULT_MAILBOX_SIGNATURE_SETTINGS, enabled: true, agentIdentity: 'person', contactUserId: 'u1' } },
    personName: async (userId) => userId === 'u1' ? 'Ada Lovelace' : null })
  assert.equal(rendered?.text, 'Ada Lovelace\nscout@acme.test')
})

test('a local organisation signs with its own profile name and asks no directory', async () => {
  const db = fakeDb({ template: TEMPLATE, members: { u1: 'Ada Lovelace' } })
  const rendered = await resolveEmailSignature(db, { organizationId: 'o', publicApiOrigin: ORIGIN,
    sender: { kind: 'user', userId: 'u1', address: 'ada@acme.test' },
    personName: async () => { throw new Error('a local organisation has no directory to ask') } })
  assert.equal(rendered?.text, 'Ada Lovelace\nada@acme.test')
})

test('the live name is read with the acting person\u2019s own session in the team they selected', async () => {
  const identity = { subject: 's1', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 1 }
  const actor = { tenant: { organizationId: 'o', teamId: 't' }, actor: { actorId: 'u1', actorType: 'user' },
    actionContext: { uoaIdentity: identity } } as unknown as Parameters<typeof signaturePersonName>[1]
  const prisma = {} as Parameters<typeof signaturePersonName>[0]
  const asked: unknown[] = []
  const directory = (answer: () => Array<{ userId: string; displayName: string | null }>) => ({
    invalidateOrganization: () => undefined,
    resolve: async (_prisma: unknown, input: unknown) => { asked.push(input); return answer() },
  }) as unknown as NonNullable<Parameters<typeof signaturePersonName>[2]>
  assert.equal(await signaturePersonName(prisma, actor, directory(() => [{ userId: 'u1', displayName: ' Ada ' }]))('u1'),
    'Ada')
  assert.deepEqual(asked, [{ organizationId: 'o', teamId: 't', userIds: ['u1'], identity }])
  // A name is cosmetic: no answer leaves the line out and never stops the email.
  assert.equal(await signaturePersonName(prisma, actor, directory(() => [{ userId: 'u1', displayName: null }]))('u1'), null)
  assert.equal(await signaturePersonName(prisma, actor, directory(() => { throw new Error('directory down') }))('u1'), null)
  assert.equal(await signaturePersonName(prisma, actor, undefined)('u1'), null)
  // A send with no person's session asks nobody.
  assert.equal(await signaturePersonName(prisma, undefined, directory(() => []))('u1'), null)
  assert.equal(asked.length, 3)
})

test('an agent signs as itself: its name, its subtitle or the default, every person field empty', async () => {
  const db = fakeDb({ template: TEMPLATE, members: { u1: 'Ada' },
    values: [{ userId: 'u1', key: 'PHONE', value: '+1' }] })
  const agent = (settings: Partial<typeof DEFAULT_MAILBOX_SIGNATURE_SETTINGS>) => resolveEmailSignature(db, {
    organizationId: 'o', publicApiOrigin: ORIGIN, sender: { kind: 'agent', agentId: 'a', displayName: 'Scout',
      address: 'scout@acme.test', settings: { ...DEFAULT_MAILBOX_SIGNATURE_SETTINGS, enabled: true, ...settings } } })
  assert.equal((await agent({}))?.text, `Scout\n${DEFAULT_AGENT_SIGNATURE_SUBTITLE}\nscout@acme.test`)
  assert.equal((await agent({ agentSubtitle: 'Support desk' }))?.text, 'Scout\nSupport desk\nscout@acme.test')
  assert.equal((await agent({ agentIdentity: 'person', contactUserId: 'u1' }))?.text, 'Ada\n+1\nscout@acme.test')
  // A contact who left the organisation falls back to the agent itself.
  assert.equal((await agent({ agentIdentity: 'person', contactUserId: 'gone' }))?.text,
    `Scout\n${DEFAULT_AGENT_SIGNATURE_SUBTITLE}\nscout@acme.test`)
  assert.equal(await agent({ enabled: false }), null)
})

test('no template, or a sender outside the organisation, signs nothing', async () => {
  const sender = { kind: 'user' as const, userId: 'u1', address: 'a@acme.test' }
  assert.equal(await resolveEmailSignature(fakeDb({ template: '' }), { organizationId: 'o', sender }), null)
  assert.equal(await resolveEmailSignature(fakeDb({ template: TEMPLATE }), { organizationId: 'o', sender }), null)
})

test('a signed message round-trips as multipart/alternative inside multipart/mixed', async () => {
  const { buildOutboundMime, parseInboundEmail } = await import('@nessie/agent-mail')
  const signature = render(`![Logo](/api/attachments/${IMAGE})\n**{FULL_NAME}**`, { FULL_NAME: 'Ada' },
    new Map([[IMAGE, linked('public-id')]]))
  const signed = appendEmailSignature('Hello Petra', signature)
  const raw = buildOutboundMime({ fromAddress: 'ada@acme.test', to: ['petra@example.test'], subject: 'Hi',
    messageId: 'sig@acme.test', text: signed.text, html: signed.html,
    attachments: [{ filename: 'a.txt', contentType: 'text/plain', content: Buffer.from('file') }] })
  assert.match(raw, /multipart\/mixed[\s\S]*multipart\/alternative/)
  const parsed = await parseInboundEmail(Buffer.from(raw))
  assert.equal(parsed.textBody.trim(), 'Hello Petra\n\n-- \nLogo\nAda')
  assert.match(parsed.htmlBody ?? '', /<strong>Ada<\/strong>/)
  assert.equal(parsed.attachments.length, 1)
})
