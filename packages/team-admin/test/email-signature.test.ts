import assert from 'node:assert/strict'
import test from 'node:test'

import { DEFAULT_MAILBOX_SIGNATURE_SETTINGS } from '@nessie/schemas'

import {
  appendEmailSignature,
  DEFAULT_AGENT_SIGNATURE_SUBTITLE,
  renderEmailSignature,
  resolveEmailSignature,
  signatureTemplateAttachmentIds,
  substituteSignatureFields,
} from '../src/email-signature.js'

/*
 * The company signature renderer (docs/standards/email-signatures.md), with no
 * database: merge-field substitution, whole-line dropping, picture rewriting,
 * the agent identity mapping and the appended message.
 */

const ORIGIN = 'https://api.nessie.test'
const IMAGE = '11111111-2222-4333-8444-555555555555'
const render = (bodyMarkdown: string, values: Record<string, string>, images = new Map<string, string>()) =>
  renderEmailSignature({ bodyMarkdown, values, publishedImages: images, publicApiOrigin: ORIGIN })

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

test('published pictures move to their public address; unpublished ones are left out', () => {
  const md = `![Logo](/api/attachments/${IMAGE})\n![Other](/api/attachments/${IMAGE.replace('1111', '9999')})\n{FULL_NAME}`
  assert.deepEqual(signatureTemplateAttachmentIds(md), [IMAGE, IMAGE.replace('1111', '9999')])
  const rendered = render(md, { FULL_NAME: 'Ada' }, new Map([[IMAGE, 'public-id']]))
  assert.ok(rendered)
  assert.match(rendered.html, new RegExp(`<img src="${ORIGIN}/api/email-signature/images/public-id" alt="Logo"`))
  assert.doesNotMatch(rendered.html, /\/api\/attachments\//)
  assert.doesNotMatch(rendered.html, /Other|data-blocked-src/)
  assert.match(rendered.text, /^Logo/)
})

test('the appended message carries a -- delimiter in text and escaped body HTML', () => {
  const signature = { html: '<p>Ada</p>', text: 'Ada' }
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
    sender: { kind: 'user', userId: 'u1', address: 'ada@acme.test' } })
  assert.equal(rendered?.text, 'Analyst\nada@acme.test')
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
    new Map([[IMAGE, 'public-id']]))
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
