import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_DEFAULT_STYLE,
  newNewsletterBlock,
  type NewsletterBlock,
  type NewsletterEmailDocument,
  type NewsletterEmailStyle,
  type NewsletterLeafBlock,
  type NewsletterSectionChild,
} from '../newsletter-email.js'
import { auditNewsletterContrast } from '../newsletter-email-audit.js'
import {
  NEWSLETTER_DARK_TEXT,
  NEWSLETTER_LIGHT_TEXT,
  newsletterAccentOn,
  newsletterButtonLook,
  newsletterButtonTextColor,
  newsletterContrast,
  newsletterDividerLook,
  newsletterFooterColor,
  newsletterHeadingType,
  newsletterLinkColor,
  newsletterPictureRadius,
  newsletterQuietColor,
  newsletterSectionSpace,
  newsletterSocialTone,
  newsletterSurfaceTextColor,
  renderNewsletterHtml,
  type NewsletterRenderContext,
} from '../newsletter-email-render.js'

// How a block looks where it sits (docs/standards/newsletter.md → "The
// email"), and the contrast check that reads the same colours: a design ships
// only when the check is silent.

const STYLE = NEWSLETTER_DEFAULT_STYLE
const WORDS = {
  answer: 'An answer', button: 'Go', caption: 'A note', heading: 'A heading', label: 'A label', month: 'May', name: 'A name',
  question: 'A question?', role: 'A role', text: 'Some words',
}

const email = (content: NewsletterBlock[], style: Partial<NewsletterEmailStyle> = {}): NewsletterEmailDocument =>
  ({ content, root: { props: { ...STYLE, ...style } } })

const context: NewsletterRenderContext = {
  assetOrigin: 'https://app.test', language: 'en-GB', logoUrl: null, openPixelUrl: null, pictureUrl: () => null,
  postalAddress: '', previewText: '', subject: 'Look', teamName: 'Acme', trackLink: (url) => url, unsubscribeAllUrl: null,
  unsubscribeUrl: null,
}

const band = (background: string, blocks: NewsletterBlock[]): NewsletterBlock =>
  ({ type: 'Section', props: { id: 'band', background, blocks: blocks as NewsletterSectionChild[] } })

test('a filled button\'s label takes the more readable of white and near-black', () => {
  for (const colour of ['#4f46e5', '#fde68a', '#22c55e', '#808080', '#000000', '#ffffff', '#ef4444', '#0ea5e9']) {
    const label = newsletterButtonTextColor(colour)
    const other = label === NEWSLETTER_LIGHT_TEXT ? NEWSLETTER_DARK_TEXT : NEWSLETTER_LIGHT_TEXT
    assert.ok(newsletterContrast(label, colour) >= newsletterContrast(other, colour), colour)
  }
  const html = renderNewsletterHtml(email([
    { type: 'Button', props: { id: 'pale', align: 'center', color: '#fde68a', label: 'Pale', url: '' } },
    { type: 'Button', props: { id: 'deep', align: 'center', label: 'Deep', url: '' } },
  ]), context)
  assert.match(html, /bgcolor="#fde68a"[^>]*><span style="[^"]*color:#111827;[^"]*">Pale</)
  assert.match(html, /bgcolor="#4f46e5"[^>]*><span style="[^"]*color:#ffffff;[^"]*">Deep</)
})

test('a button is its own colour, else the accent, else the text\'s colour where the accent is the band', () => {
  assert.equal(newsletterButtonLook(STYLE, '#ffffff', {}).background, STYLE.accentColor)
  assert.equal(newsletterButtonLook(STYLE, '#ffffff', { color: '#16a34a' }).background, '#16a34a')
  // On a band of the accent itself the button would vanish: it takes what reads on the band.
  const onAccent = newsletterButtonLook(STYLE, STYLE.accentColor, {})
  assert.deepEqual([onAccent.background, onAccent.color], ['#ffffff', NEWSLETTER_DARK_TEXT])
  const outline = newsletterButtonLook(STYLE, '#ffffff', { look: 'outline', size: 'lg', width: 'full' })
  assert.deepEqual(outline, {
    background: null, border: STYLE.accentColor, color: STYLE.accentColor, fontSize: 17, full: true,
    paddingX: 30, paddingY: 16, radius: 6,
  })
  assert.equal(newsletterButtonLook({ ...STYLE, buttonShape: 'pill' }, '#ffffff', { size: 'sm' }).radius, 999)
  assert.equal(newsletterButtonLook({ ...STYLE, buttonShape: 'square' }, '#ffffff', {}).radius, 0)
})

test('a link is the accent where it reads, else the text\'s own colour, and is underlined either way', () => {
  assert.equal(newsletterLinkColor(STYLE, '#ffffff'), STYLE.accentColor)
  assert.equal(newsletterLinkColor(STYLE, '#4338ca'), NEWSLETTER_LIGHT_TEXT)
  const html = renderNewsletterHtml(email([band('#4f46e5', [
    { type: 'Text', props: { id: 't', html: '<p>See <a href="https://acme.test">the menu</a></p>' } },
  ])]), context)
  assert.match(html, new RegExp(String.raw`<a href="https:\/\/acme\.test" target="_blank" style="color:#ffffff;text-decoration:underline;">the menu<\/a>`))
})

test('Social icons are the tone asked for, else the one that reads on what they sit on', () => {
  assert.equal(newsletterSocialTone(undefined, '#ffffff'), 'dark')
  assert.equal(newsletterSocialTone('auto', '#111827'), 'light')
  assert.equal(newsletterSocialTone('dark', '#111827'), 'dark')
  const social = (tone?: 'dark' | 'light'): NewsletterBlock => ({
    type: 'Social', props: { id: 's', align: 'center', links: [{ network: 'x', url: 'https://x.com/acme' }], ...(tone ? { tone } : {}) },
  })
  assert.match(renderNewsletterHtml(email([band('#111827', [social()])]), context), /newsletter-social\/light\/x\.png/)
  assert.match(renderNewsletterHtml(email([social()]), context), /newsletter-social\/dark\/x\.png/)
  assert.match(renderNewsletterHtml(email([social('light')]), context), /newsletter-social\/light\/x\.png/)
})

test('the footer is quieter than the text while that still reads, and at full strength where it would not', () => {
  const quiet = newsletterFooterColor(STYLE)
  assert.notEqual(quiet, STYLE.textColor)
  assert.ok(newsletterContrast(quiet, STYLE.backgroundColor) >= 4.5)
  const grey = { ...STYLE, backgroundColor: '#ffffff', textColor: '#555555' }
  assert.equal(newsletterFooterColor(grey), '#555555')
  // On a dark page the footer is drawn in what reads there, not the card's dark text.
  const dark = { ...STYLE, backgroundColor: '#0b1220' }
  assert.ok(newsletterContrast(newsletterFooterColor(dark), '#0b1220') >= 4.5)
  assert.match(renderNewsletterHtml(email([], grey), context), /font-size:12px;line-height:1\.6;color:#555555;">/)
})

test('the quieter tones, the text on a surface and the accent on one', () => {
  assert.equal(newsletterSurfaceTextColor(STYLE, '#ffffff'), STYLE.textColor)
  assert.equal(newsletterSurfaceTextColor(STYLE, '#111827'), NEWSLETTER_LIGHT_TEXT)
  const quieter = newsletterQuietColor(STYLE.textColor, '#ffffff')
  assert.notEqual(quieter, STYLE.textColor)
  assert.ok(newsletterContrast(quieter, '#ffffff') >= 4.5)
  // Text already as quiet as it can read stays as it is.
  assert.equal(newsletterQuietColor('#767676', '#ffffff'), '#767676')
  assert.equal(newsletterAccentOn(STYLE, '#ffffff', STYLE.textColor), STYLE.accentColor)
  assert.equal(newsletterAccentOn(STYLE, STYLE.accentColor, NEWSLETTER_LIGHT_TEXT), NEWSLETTER_LIGHT_TEXT)
})

test('headings, bands, pictures and rules are drawn at the sizes the table names', () => {
  assert.deepEqual(newsletterHeadingType('giant'), { fontSize: 60, lineHeight: 1.02, tag: 'h1' })
  assert.deepEqual(newsletterHeadingType('display'), { fontSize: 40, lineHeight: 1.1, tag: 'h1' })
  assert.deepEqual(newsletterHeadingType('h3'), { fontSize: 16, lineHeight: 1.35, tag: 'h3' })
  assert.deepEqual(newsletterSectionSpace({}), { box: false, paddingX: 32, paddingY: 24 })
  assert.deepEqual(newsletterSectionSpace({ shape: 'box', padding: 'lg' }), { box: true, paddingX: 24, paddingY: 40 })
  assert.deepEqual(newsletterSectionSpace({ padding: 'none' }), { box: false, paddingX: 0, paddingY: 0 })
  assert.equal(newsletterPictureRadius('circle', false), 9999)
  assert.equal(newsletterPictureRadius(undefined, true), 0)
  assert.equal(newsletterPictureRadius(undefined, false), 4)
  assert.equal(newsletterPictureRadius('rounded', true), 4)
  assert.deepEqual(newsletterDividerLook({}), { color: '#d9dce1', thickness: 1, width: '100%' })
  assert.deepEqual(newsletterDividerLook({ color: '#111827', thickness: 'lg', width: 'short' }),
    { color: '#111827', thickness: 4, width: '80px' })
  assert.equal(newsletterDividerLook({ width: 'half' }).width, '50%')
})

// ─── The contrast check ────────────────────────────────────────────────────

const found = (content: NewsletterBlock[], style: Partial<NewsletterEmailStyle> = {}) =>
  auditNewsletterContrast(email(content, style)).map((issue) => `${issue.blockId}:${issue.what}`)

const leaf = (type: NewsletterBlock['type'], settings: Record<string, unknown>, id = 'x'): NewsletterBlock => {
  const fresh = newNewsletterBlock(type, WORDS)
  return { ...fresh, props: { ...fresh.props, id, ...settings } } as NewsletterBlock
}

test('every kind as it lands on the canvas, in the default style, is easy to see', () => {
  assert.deepEqual(found(NEWSLETTER_BLOCK_TYPES.map((type, index) => leaf(type, {}, `b${index}`))), [])
})

test('each rule names the pair that is hard to see, and is silent once it is not', () => {
  const cases: Array<[name: string, fires: NewsletterBlock[], silent: NewsletterBlock[], what: string,
    style?: Partial<NewsletterEmailStyle>]> = [
    ['a pale heading', [leaf('Heading', { color: '#e5e7eb' })], [leaf('Heading', {})], 'heading'],
    // A small heading reads as text, a large one at the lower large-text contrast.
    ['a small grey heading', [leaf('Heading', { color: '#888888', level: 'h3' })], [leaf('Heading', { color: '#888888' })], 'heading'],
    ['pale text', [leaf('Text', { color: '#9ca3af' })], [leaf('Text', { color: '#4b5563' })], 'text'],
    ['a link in a light accent', [leaf('Text', { html: '<p><a href="https://a.test">a</a></p>' })], [leaf('Text', {})], 'link',
      { accentColor: '#ef4444' }],
    ['a button the colour of the card', [leaf('Button', { color: '#f3f4f6' })], [leaf('Button', { color: '#1d4ed8' })], 'button'],
    ['a label that reads on neither', [leaf('Button', { color: '#808080' })], [leaf('Button', { color: '#767676' })], 'buttonLabel'],
    ['an outlined button in a light colour', [leaf('Button', { color: '#f59e0b', look: 'outline' })],
      [leaf('Button', { color: '#b45309', look: 'outline' })], 'buttonLabel'],
    ['a rule that does not show', [leaf('Divider', { color: '#fafafa' })], [leaf('Divider', {})], 'divider'],
    ['light icons on the card', [leaf('Social', { tone: 'light' })], [leaf('Social', { tone: 'auto' })], 'icon'],
    ['a pale number', [leaf('Stat', { color: '#e5e7eb' })], [leaf('Stat', {})], 'heading'],
    ['a pale badge', [leaf('Badge', { color: '#f9fafb' })], [leaf('Badge', {})], 'mark'],
    ['an outlined badge in a light colour', [leaf('Badge', { color: '#f59e0b', look: 'outline' })], [leaf('Badge', { look: 'outline' })], 'text'],
    ['pale links in a menu', [leaf('Menu', { color: '#d1d5db' })], [leaf('Menu', {})], 'text'],
    ['pale step marks', [leaf('Steps', { color: '#fafafa' })], [leaf('Steps', {})], 'mark'],
    ['a pale calendar leaf', [leaf('Event', { color: '#fafafa' })], [leaf('Event', {})], 'mark'],
    ['a pale bar', [leaf('Progress', { color: '#fafafa' })], [leaf('Progress', {})], 'mark'],
    ['a pale voucher code', [leaf('Coupon', { color: '#fde68a' })], [leaf('Coupon', { background: '#111827' })], 'heading'],
    ['pale stars', [leaf('Rating', { color: '#fde68a' })], [leaf('Rating', {})], 'mark'],
    ['a pale quotation mark', [leaf('Quote', { markColor: '#fafafa' })], [leaf('Quote', { markColor: '#b45309' })], 'mark'],
    ['a mark lost in its box', [leaf('Quote', { background: '#111827', markColor: '#1f2937' })],
      [leaf('Quote', { background: '#111827' })], 'mark'],
    ['a pale price', [leaf('Price', { color: '#e5e7eb' })], [leaf('Price', {})], 'heading'],
    ['pale plans', [leaf('Pricing', { color: '#fde68a' })], [leaf('Pricing', {})], 'text'],
    ['an outline on the card that does not show', [leaf('Card', { border: '#fefefe' })], [leaf('Card', { border: '#d1d5db' })], 'divider'],
    ['a box\'s outline', [leaf('Section', { border: '#fefefe', shape: 'box' })],
      // A band has no outline to see: its border is not drawn against the card.
      [leaf('Section', { border: '#fefefe' })], 'divider'],
    ['a column\'s outline', [leaf('Columns', { cellBorder: '#fdfdfd' })], [leaf('Columns', { cellBorder: '#d1d5db' })], 'divider'],
  ]
  for (const [name, fires, silent, what, style] of cases) {
    assert.deepEqual(found(fires, style), [`x:${what}`], `${name} fires`)
    assert.deepEqual(found(silent, style), [], `${name} is silent`)
  }
})

test('words over a picture are checked against the least helpful picture there could be', () => {
  const hero = (settings: Record<string, unknown>) => found([leaf('Hero', settings)])
  assert.deepEqual(hero({ shade: 'dark' }), [])
  assert.deepEqual(hero({ shade: 'light' }), [])
  // The lightest veil carries a headline over a white picture; a line of body text over it is not yet easy to read.
  assert.deepEqual(hero({ shade: 'dark', strength: 'sm' }), ['x:text'])
  // A veil that follows where the Hero sits reads on a light email and inside a dark band.
  assert.deepEqual(hero({ shade: 'auto' }), [])
  assert.deepEqual(found([band('#111827', [leaf('Hero', { shade: 'auto' })])]), [])
  assert.deepEqual(hero({ shade: 'light', strength: 'sm' }), ['x:text'])
  assert.deepEqual(hero({ shade: 'dark', strength: 'sm', heading: '', text: '' }), [])
})

test('a block is checked against what it sits on, however deep, and the footer against the page', () => {
  const inDark = (block: NewsletterBlock) => [band('#ffffff', [{
    type: 'Columns',
    props: { id: 'cols', layout: 'equal', left: [{ type: 'Card', props: { id: 'card', background: '#111827', blocks: [block as NewsletterLeafBlock] } }],
      middle: [], middleRight: [], right: [] },
  }])]
  // The email's own text colour on a dark card is replaced by what reads there; its own colour is not.
  assert.deepEqual(found(inDark(leaf('Text', {}, 'deep'))), [])
  const issues = auditNewsletterContrast(email(inDark(leaf('Text', { color: '#1f2937' }, 'deep'))))
  assert.deepEqual(issues.map((issue) => [issue.blockId, issue.what, issue.background, issue.needed]), [['deep', 'text', '#111827', 4.5]])
  assert.ok((issues[0]?.ratio ?? 99) < 4.5)
  // A column drawn as a card is the surface of what it holds.
  assert.deepEqual(found([leaf('Columns', { cellBackground: '#111827', left: [leaf('Heading', {}, 'h')] })]), [])
  assert.deepEqual(found([leaf('Columns', { cellBackground: '#111827', left: [leaf('Heading', { color: '#1f2937' }, 'h')] })]), ['h:heading'])
  // A mid-grey page has no footer colour that reads.
  assert.deepEqual(found([], { backgroundColor: '#808080' }), ['footer:footer'])
  assert.deepEqual(found([]), [])
})
