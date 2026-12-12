import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { DEFAULT_SIGNATURE_DESIGN, type SignatureDesign } from '@nessie/schemas'
import { renderSignatureDesign } from '@nessie/schemas/email-signature-render'
import { renderEmailSignature } from '../src/email-signature.js'
import { readMailboxSignatureSettings } from '../src/mailbox-signature-settings.js'

const LOGO = '11111111-2222-4333-8444-555555555555'
const BANNER = '11111111-2222-4333-8444-666666666666'
const DETAIL = '11111111-2222-4333-8444-777777777777'
const SITE = 'https://example.test'
const pictures = new Map([LOGO, BANNER, DETAIL].map((id) => [id, {
  imageId: id, mime: 'image/png', sizeBytes: 528, width: 900, height: 300,
}]))
const design: SignatureDesign = {
  ...DEFAULT_SIGNATURE_DESIGN, divider: true, accentColor: '#345679', smallPrint: 'Private <mail> & "details"',
  logo: { attachmentId: LOGO, width: 120, link: SITE },
  banner: { attachmentId: BANNER, description: 'Open "news" <today>', link: `${SITE}/news?a=1&b=2` },
}
const render = (bodyMarkdown: string, layout?: SignatureDesign | null) => renderEmailSignature({
  bodyMarkdown, design: layout, publicApiOrigin: SITE, publishedImages: pictures,
  values: { FULL_NAME: 'Ada "A" <Lovelace>', EMAIL: 'ada@example.test' },
})

for (const layout of ['stacked', 'sideBySide'] as const) {
  test(`${layout} draws the logo, details, banner and small print as email-safe rows`, () => {
    const result = render(`**{FULL_NAME}**\nTel: {PHONE}\n{EMAIL}\n[![An image](/api/attachments/${DETAIL})](${SITE}/about)`,
      { ...design, layout })
    assert.ok(result)
    assert.match(result.html, /<table role="presentation"[^>]+border-top:1px solid #345679/)
    assert.match(result.html, /width="120" height="40"/)
    assert.match(result.html, /width="600" height="200"/)
    assert.match(result.html, /alt="Open &quot;news&quot; &lt;today&gt;"/)
    assert.match(result.html, /href="https:\/\/example\.test\/about"[^>]*><span[^>]*><img/)
    assert.match(result.html, /href="https:\/\/example\.test\/news\?a=1&amp;b=2"/)
    assert.match(result.html, /color:#345679;text-decoration:underline/)
    assert.match(result.html, /color:#767676;font-size:11px/)
    assert.doesNotMatch(result.html, /Tel:|background/)
    assert.match(result.html, layout === 'stacked' ? /<\/td><\/tr><tr><td valign="top"><p>/ : /<\/td><td valign="top"><p>/)
    assert.equal(result.inlineImages.length, 3)
    assert.ok(result.text.includes('Ada "A" <Lovelace>'))
    assert.ok(result.text.endsWith(`Open "news" <today>: <${SITE}/news?a=1&b=2>\n\nPrivate <mail> & "details"`))
  })
}

test('optional parts can be removed independently and pictures can sign without details', () => {
  assert.equal(render('Tel: {PHONE}', DEFAULT_SIGNATURE_DESIGN), null)
  assert.equal(render('', { ...DEFAULT_SIGNATURE_DESIGN, divider: true }), null)
  const details = render('Thanks', DEFAULT_SIGNATURE_DESIGN)
  assert.ok(details)
  assert.doesNotMatch(details.html, /<img|border-top|font-size:11px/)
  assert.equal(details.text, 'Thanks')
  const bannerOnly = render('', { ...DEFAULT_SIGNATURE_DESIGN, banner: { ...design.banner!, link: null } })
  assert.equal(bannerOnly?.text, 'Open "news" <today>')
  assert.doesNotMatch(bannerOnly?.html ?? '', /<a\b/)
  assert.equal(render('', { ...DEFAULT_SIGNATURE_DESIGN, smallPrint: 'Just the footer' })?.text, 'Just the footer')
  assert.ok(render('', { ...DEFAULT_SIGNATURE_DESIGN, logo: { ...design.logo!, link: null } })?.html.includes('<img'))
})

test('a null design leaves the old signature bytes and picture attributes unchanged', () => {
  const body = `**{FULL_NAME}**\n![Logo](/api/attachments/${LOGO})`
  assert.deepEqual(render(body, null), render(body))
  assert.equal(render(body, null)?.html,
    `<p><strong>Ada "A" &lt;Lovelace&gt;</strong><br />\n<img src="cid:sig-${LOGO}@nessie" alt="Logo" /></p>`)
})

test('pictures with unknown dimensions still have an Outlook width', () => {
  const result = renderEmailSignature({
    bodyMarkdown: `![Uploaded](/api/attachments/${DETAIL})\n![Remote](${SITE}/remote.png)`,
    design: { ...DEFAULT_SIGNATURE_DESIGN, banner: design.banner }, publicApiOrigin: SITE, values: {},
    publishedImages: new Map([BANNER, DETAIL].map((id) => [id, { imageId: id, mime: 'image/png', sizeBytes: 528 }])),
  })
  assert.ok(result)
  const images = result.html.match(/<img\b[^>]*>/g) ?? []
  assert.equal(images.length, 3)
  for (const image of images) {
    assert.match(image, /\bwidth="600"/)
    assert.doesNotMatch(image, /\bheight="/)
  }
})

test('the shared renderer validates the accent before drawing the divider or links', () => {
  for (const accentColor of ['#012345; background:red', '#012345\n', 'orange']) {
    const { html } = renderSignatureDesign({ ...DEFAULT_SIGNATURE_DESIGN, accentColor, divider: true },
      '<a href="https://example.test/">Link</a>', () => undefined)
    assert.match(html, /border-top:1px solid #808080/)
    assert.doesNotMatch(html, /<span|background|orange|#012345/)
  }
})

for (const kind of ['mailbox', 'comms', 'agent'] as const) {
  test(`${kind} uses the company setting unless the address has its own`, async () => {
    for (const applyToAll of [true, false]) {
      for (const own of [undefined, null, true, false]) {
        const db = {
          operationReceipt: {
            findUnique: async ({ where }: { where: { scopeKind_scopeId_operationKey: { scopeKind: string } } }) => {
              const scopeKind = where.scopeKind_scopeId_operationKey.scopeKind
              if (scopeKind === 'mailbox_signature_setting') {
                return own === undefined ? null
                  : { payload: { enabled: own, agentIdentity: 'agent', agentSubtitle: 'Support', contactUserId: null } }
              }
              if (scopeKind === 'email_signature_template') {
                assert.ok(own == null)
                return { payload: { applyToAll } }
              }
              return null
            },
          },
        } as unknown as PrismaClient
        const setting = await readMailboxSignatureSettings(db, { organizationId: 'company', kind, mailboxId: 'address' })
        assert.equal(setting.enabled, own ?? applyToAll)
        assert.equal(setting.source, own == null ? 'company' : 'address')
        assert.equal(setting.agentSubtitle, own === undefined ? null : 'Support')
      }
    }
  })
}
