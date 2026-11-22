import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NEWSLETTER_DEFAULT_STYLE,
  NewsletterEmailDocumentSchema,
  emptyNewsletterDocument,
  newNewsletterBlock,
  newsletterContentWarnings,
  newsletterDocumentText,
  newsletterHtmlToText,
  newsletterLinks,
  newsletterPictureIds,
  type NewsletterBlock,
  type NewsletterEmailDocument,
} from '../newsletter-email.js'
import {
  findNewsletterBlock,
  insertNewsletterBlock,
  moveNewsletterBlock,
  removeNewsletterBlock,
  updateNewsletterBlock,
  updateNewsletterStyle,
} from '../newsletter-email-edit.js'
import {
  newsletterBandTextColor,
  newsletterButtonTextColor,
  newsletterPreviewContext,
  renderNewsletterHtml,
  renderNewsletterText,
  type NewsletterRenderContext,
} from '../newsletter-email-render.js'
import {
  findNewsletterFont,
  newsletterFontFallbackName,
  newsletterFontHref,
  newsletterFontStack,
  newsletterFonts,
} from '../newsletter-fonts.js'
import { newsletterEffectiveAgent, newsletterMissingSteps } from '../newsletter.js'

const PICTURE = '11111111-1111-4111-8111-111111111111'
const WORDS = {
  answer: 'An answer.', button: 'Read more', caption: 'A note', heading: 'A heading', label: 'A label', month: 'May',
  name: 'A name', question: 'A question?', role: 'A role', text: 'Some words.',
}

const heading: NewsletterBlock = { props: { align: 'left', id: 'h', level: 'h1', text: 'October <news>' }, type: 'Heading' }
const text: NewsletterBlock = {
  props: {
    html: '<p>Hello <strong>there</strong>, see <a href="https://acme.test/menu?a=1&amp;b=2">the menu</a>.</p>'
      + '<ul><li><p>One</p></li><li><p>Two</p></li></ul><p style="text-align: center;">Bye</p>',
    id: 't',
  },
  type: 'Text',
}
const button: NewsletterBlock = { props: { align: 'center', id: 'b', label: 'Order', url: 'https://acme.test/order' }, type: 'Button' }
const picture: NewsletterBlock = {
  props: { align: 'center', alt: 'Beans', id: 'p', link: 'https://acme.test/menu?a=1&b=2', pictureId: PICTURE, width: 'full' },
  type: 'Picture',
}
const columns: NewsletterBlock = {
  props: {
    id: 'c',
    layout: 'wideLeft',
    left: [{ props: { align: 'left', id: 'cl', level: 'h2', text: 'Left' }, type: 'Heading' }],
    middle: [],
    middleRight: [],
    right: [{ props: { align: 'left', id: 'cr', label: 'Right', url: '' }, type: 'Button' }],
  },
  type: 'Columns',
}

// A fresh copy each time: a test that changes a block must not change the next test's.
const sample = (): NewsletterEmailDocument => structuredClone({
  content: [
    { props: { align: 'left', id: 'l', size: 'md' }, type: 'Logo' }, heading, text, picture, button, columns,
    { props: { id: 'd' }, type: 'Divider' }, { props: { height: 'lg', id: 's' }, type: 'Spacer' },
  ],
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
} satisfies NewsletterEmailDocument)

const context = (overrides: Partial<NewsletterRenderContext> = {}): NewsletterRenderContext => ({
  language: 'en-GB',
  logoUrl: 'https://api.test/logo.png',
  openPixelUrl: 'https://api.test/o/TOKEN.gif',
  pictureUrl: (id) => (id === PICTURE ? 'https://api.test/assets/beans' : null),
  postalAddress: 'Acme Coffee\n1 Roast Street',
  previewText: 'This month at Acme',
  subject: 'October & news',
  teamName: 'Acme Coffee',
  trackLink: (url) => `https://api.test/c/${encodeURIComponent(url)}`,
  unsubscribeAllUrl: 'https://app.test/u/TOKEN?scope=all',
  unsubscribeUrl: 'https://app.test/u/TOKEN',
  ...overrides,
})

test('the catalogue holds every Google family, most used first', () => {
  const fonts = newsletterFonts()
  assert.ok(fonts.length > 1500)
  assert.equal(findNewsletterFont('Inter')?.category, 'sans-serif')
  assert.equal(findNewsletterFont('Not A Font'), null)
  assert.equal(newsletterFontStack('Lora'), '"Lora", Georgia, "Times New Roman", serif')
  assert.equal(newsletterFontFallbackName('Lora'), 'Georgia')
  assert.match(newsletterFontHref('Open Sans') ?? '', /family=Open\+Sans:wght@400;700&display=swap$/)
})

test('a family without a bold face is asked for without one', () => {
  const regularOnly = newsletterFonts().find((font) => !font.hasBold)
  assert.ok(regularOnly)
  assert.doesNotMatch(newsletterFontHref(regularOnly.family) ?? '', /wght/)
})

test('a stored document is validated: known blocks, unique ids, a real font, hex colours', () => {
  assert.equal(NewsletterEmailDocumentSchema.safeParse(sample()).success, true)
  assert.equal(NewsletterEmailDocumentSchema.safeParse(emptyNewsletterDocument()).success, true)
  const twice = sample()
  twice.content.push({ props: { id: 'd' }, type: 'Divider' })
  assert.equal(NewsletterEmailDocumentSchema.safeParse(twice).success, false)
  const badFont = updateNewsletterStyle(sample(), { fontFamily: 'Comic Sans From Nowhere' })
  assert.equal(NewsletterEmailDocumentSchema.safeParse(badFont).success, false)
  const badColour = updateNewsletterStyle(sample(), { accentColor: 'red' })
  assert.equal(NewsletterEmailDocumentSchema.safeParse(badColour).success, false)
  const nested = sample()
  const outer = nested.content.find((entry) => entry.type === 'Columns')
  assert.ok(outer && outer.type === 'Columns')
  ;(outer.props.left as unknown[]).push({ props: { id: 'x', layout: 'equal', left: [], middle: [], middleRight: [], right: [] }, type: 'Columns' })
  assert.equal(NewsletterEmailDocumentSchema.safeParse(nested).success, false)
  const script = sample()
  ;(script.content[4] as { props: { url: string } }).props.url = 'javascript:alert(1)'
  assert.equal(NewsletterEmailDocumentSchema.safeParse(script).success, false)
})

test('what the builder adds beyond the contract is dropped on parse', () => {
  const parsed = NewsletterEmailDocumentSchema.parse({
    ...sample(), zones: {}, root: { props: { ...NEWSLETTER_DEFAULT_STYLE, title: 'x' }, readOnly: {} },
  })
  assert.deepEqual(Object.keys(parsed).sort(), ['content', 'root'])
  assert.deepEqual(Object.keys(parsed.root.props).sort(), ['accentColor', 'backgroundColor', 'fontFamily', 'textColor'])
})

test('the links are each address once, in reading order, with the words they are on', () => {
  assert.deepEqual(newsletterLinks(sample()), [
    { label: 'the menu', url: 'https://acme.test/menu?a=1&b=2' },
    { label: 'Order', url: 'https://acme.test/order' },
  ])
  assert.deepEqual(newsletterPictureIds(sample()), [PICTURE])
})

test('the text is what a recipient reads', () => {
  assert.equal(newsletterHtmlToText('<p>A &amp; B</p><ul><li><p>One</p></li></ul>'), 'A & B\n- One')
  assert.match(newsletterDocumentText(sample()), /October <news>\nHello there, see the menu\./)
})

test('the warnings name blocks that would arrive empty or lead nowhere', () => {
  assert.deepEqual(newsletterContentWarnings(sample()), ['buttonWithoutLink'])
  const bare = insertNewsletterBlock(emptyNewsletterDocument(), newNewsletterBlock('Picture', WORDS),
    { index: 0, slot: { container: 'root' } })
  assert.deepEqual(newsletterContentWarnings(bare), ['pictureMissing'])
})

test('blocks are inserted, moved, changed and removed without touching the original', () => {
  const original = sample()
  const added = insertNewsletterBlock(original, newNewsletterBlock('Text', WORDS),
    { index: 0, slot: { container: 'column', id: 'c', side: 'right' } })
  assert.notEqual(added, original)
  assert.equal((findNewsletterBlock(added, 'c') as { props: { right: unknown[] } }).props.right.length, 2)
  assert.equal((findNewsletterBlock(original, 'c') as { props: { right: unknown[] } }).props.right.length, 1)

  // A Two columns block never goes inside another.
  const refused = insertNewsletterBlock(original, newNewsletterBlock('Columns', WORDS),
    { index: 0, slot: { container: 'column', id: 'c', side: 'left' } })
  assert.equal(refused, original)

  const moved = moveNewsletterBlock(original, 'h', { index: 5, slot: { container: 'root' } })
  assert.deepEqual(moved.content.map((entry) => entry.props.id), ['l', 't', 'p', 'b', 'h', 'c', 'd', 's'])
  const intoColumn = moveNewsletterBlock(original, 'b', { index: 1, slot: { container: 'column', id: 'c', side: 'left' } })
  assert.deepEqual((findNewsletterBlock(intoColumn, 'c') as { props: { left: Array<{ props: { id: string } }> } })
    .props.left.map((entry) => entry.props.id), ['cl', 'b'])

  const changed = updateNewsletterBlock(original, 'b', { id: 'other', label: 'Buy' })
  assert.deepEqual(findNewsletterBlock(changed, 'b')?.props, { align: 'center', id: 'b', label: 'Buy', url: 'https://acme.test/order' })

  const removed = removeNewsletterBlock(original, 'cr')
  assert.equal(findNewsletterBlock(removed, 'cr'), null)
  assert.equal(removeNewsletterBlock(original, 'nope'), original)
})

test('the email is tables with every text escaped and every web link counted', () => {
  const html = renderNewsletterHtml(sample(), context())
  assert.match(html, /^<!doctype html>/)
  assert.match(html, /<title>October &amp; news<\/title>/)
  assert.match(html, /October &lt;news&gt;/)
  assert.doesNotMatch(html, /<news>/)
  // The rich text link and the button go through the click counter; the address is escaped once.
  assert.match(html, /href="https:\/\/api\.test\/c\/https%3A%2F%2Facme\.test%2Fmenu%3Fa%3D1%26b%3D2"/)
  assert.match(html, /href="https:\/\/api\.test\/c\/https%3A%2F%2Facme\.test%2Forder"/)
  assert.match(html, /<img src="https:\/\/api\.test\/assets\/beans" width="536" alt="Beans"/)
  assert.match(html, /<img src="https:\/\/api\.test\/logo\.png" height="56" alt="Acme Coffee"/)
  assert.match(html, /This month at Acme/)
  assert.match(html, /<img src="https:\/\/api\.test\/o\/TOKEN\.gif" width="1" height="1"/)
  assert.match(html, /href="https:\/\/app\.test\/u\/TOKEN"[^>]*>Unsubscribe from this list</)
  assert.match(html,
    /href="https:\/\/app\.test\/u\/TOKEN\?scope=all"[^>]*>Unsubscribe from every newsletter from Acme Coffee</)
  assert.match(html, /Acme Coffee<br>1 Roast Street/)
  // A button without a link is drawn but is not a link.
  assert.match(html, /<span style="display:inline-block[^"]*"[^>]*>Right<\/span>/)
  // The first paragraph starts at the block's top; a list item's paragraph sits on its bullet's line.
  assert.match(html, /<div style="font-size:16px;line-height:1\.55;"><p style="margin:0;">Hello/)
  assert.match(html, /<li style="margin:0 0 4px 0;"><p style="margin:0;">One<\/p>/)
  assert.match(html, /<p style="margin:12px 0 0 0;text-align:center;">Bye<\/p>/)
  // Columns keep their shares of the row once the gap between them is taken out, and stack on a phone,
  // where the gap is a cell of its own that becomes the space between them.
  assert.match(html, /class="nl-col" width="63\.54%"[^>]*><table[^>]*><tr><td[^>]*><h2[^>]*>Left/)
  assert.match(html, /<td class="nl-gap" width="3\.73%"/)
  assert.match(html, /class="nl-col" width="32\.73%"/)
  assert.match(html, /\.nl-col\{display:block !important;width:100% !important/)
  // Outlook is told the fallback outright.
  assert.match(html, /<!--\[if mso\]>.*Helvetica, Arial/)
})

/** A band at the top holding the logo, then a heading, then three columns in a second band. */
const banded = (): NewsletterEmailDocument => structuredClone({
  content: [
    {
      props: { background: '#1e293b', blocks: [{ props: { align: 'center', id: 'bl', size: 'md' }, type: 'Logo' }], id: 'top' },
      type: 'Section',
    },
    heading,
    {
      props: {
        background: '#eef1f5',
        blocks: [{
          props: {
            id: 'three',
            layout: 'thirds',
            left: [{ props: { align: 'left', id: 'one', level: 'h2', text: 'One' }, type: 'Heading' }],
            middle: [{ props: { align: 'left', id: 'two', level: 'h2', text: 'Two' }, type: 'Heading' }],
            middleRight: [],
            right: [{ props: { align: 'left', id: 'tri', level: 'h2', text: 'Three' }, type: 'Heading' }],
          },
          type: 'Columns',
        }],
        id: 'low',
      },
      type: 'Section',
    },
  ],
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
}) as NewsletterEmailDocument

test('a Section is a band from edge to edge; three columns hold a middle, and only they do', () => {
  assert.equal(NewsletterEmailDocumentSchema.safeParse(banded()).success, true)
  // A Section only in the email itself; a column holds no Columns block.
  const inSection = banded()
  const low = inSection.content[2]
  assert.ok(low?.type === 'Section')
  ;(low.props.blocks as unknown[]).push({ props: { background: '#ffffff', blocks: [], id: 'deep' }, type: 'Section' })
  assert.equal(NewsletterEmailDocumentSchema.safeParse(inSection).success, false)
  // Two columns keep nothing in the middle.
  const stray = structuredClone(sample())
  const two = stray.content.find((entry) => entry.type === 'Columns')
  assert.ok(two?.type === 'Columns')
  two.props.middle.push({ props: { id: 'lost' }, type: 'Divider' })
  assert.equal(NewsletterEmailDocumentSchema.safeParse(stray).success, false)

  const html = renderNewsletterHtml(banded(), context())
  // The top band meets the card's rounded top; the text on the dark band is white, on the light one the email's own.
  const band = (colour: string, text: string, radius: string) => '<td class="nl-row" '
    + `bgcolor="${colour}" style="background:${colour};color:${text};padding:24px 32px;border-radius:${radius};">`
  assert.ok(html.includes(band('#1e293b', '#ffffff', '8px 8px 0px 0px')))
  assert.ok(html.includes(band('#eef1f5', '#1f2937', '0px 0px 8px 8px')))
  // The heading between them keeps the card's padding where it meets a band.
  assert.match(html, /<td class="nl-row nl-row-top nl-row-bottom" style="padding:32px 32px 32px 32px;"><h1/)
  // Three equal columns with a gap cell between each two, which stacks as the space between them on a phone.
  assert.match(html, new RegExp(String.raw`class="nl-col" width="30\.84%"[^>]*><table[^>]*><tr><td[^>]*><h2[^>]*>One<\/h2><\/td><\/tr><\/table><\/td><td class="nl-gap"`))
  assert.match(html, new RegExp(String.raw`class="nl-col" width="30\.85%"[^>]*><table[^>]*><tr><td[^>]*><h2[^>]*>Two<\/h2><\/td><\/tr><\/table><\/td><td class="nl-gap"`))
  assert.match(html, new RegExp(String.raw`class="nl-col" width="30\.84%"[^>]*><table[^>]*><tr><td[^>]*><h2[^>]*>Three<\/h2><\/td><\/tr><\/table><\/td><\/tr>`))
  assert.deepEqual(renderNewsletterText(banded(), context()).split('\n\n').slice(0, 5),
    ['Acme Coffee', 'October <news>', 'One', 'Two', 'Three'])
  assert.equal(newsletterBandTextColor(NEWSLETTER_DEFAULT_STYLE, '#fde68a'), NEWSLETTER_DEFAULT_STYLE.textColor)
  assert.equal(newsletterBandTextColor({ ...NEWSLETTER_DEFAULT_STYLE, textColor: '#f8fafc' }, '#fef3c7'), '#111827')
})

test('blocks go into a Section and its columns, and three columns falling to two keep the middle', () => {
  const original = banded()
  const intoBand = insertNewsletterBlock(original, newNewsletterBlock('Columns', WORDS),
    { index: 1, slot: { container: 'section', id: 'top' } })
  const top = findNewsletterBlock(intoBand, 'top')
  assert.ok(top?.type === 'Section')
  assert.deepEqual(top.props.blocks.map((entry) => entry.type), ['Logo', 'Columns'])
  // A Section never goes inside a Section, nor a Columns block inside a column.
  const refusedBand = insertNewsletterBlock(original, newNewsletterBlock('Section', WORDS),
    { index: 0, slot: { container: 'section', id: 'top' } })
  assert.equal(refusedBand, original)
  assert.equal(moveNewsletterBlock(original, 'three', { index: 0, slot: { container: 'column', id: 'three', side: 'left' } }),
    original)
  // Into the middle of the three columns inside the lower band, and out to the email.
  const intoMiddle = moveNewsletterBlock(original, 'h', { index: 1, slot: { container: 'column', id: 'three', side: 'middle' } })
  const three = findNewsletterBlock(intoMiddle, 'three')
  assert.ok(three?.type === 'Columns')
  assert.deepEqual(three.props.middle.map((entry) => entry.props.id), ['two', 'h'])
  assert.deepEqual(intoMiddle.content.map((entry) => entry.props.id), ['top', 'low'])
  const outAgain = moveNewsletterBlock(intoMiddle, 'two', { index: 0, slot: { container: 'root' } })
  assert.deepEqual(outAgain.content.map((entry) => entry.props.id), ['two', 'top', 'low'])
  // Three columns become two: the middle's blocks follow the left column's.
  const two = findNewsletterBlock(updateNewsletterBlock(intoMiddle, 'three', { layout: 'equal', middle: [] }), 'three')
  assert.ok(two?.type === 'Columns')
  const ids = (side: ReadonlyArray<{ props: { id: string } }>) => side.map((entry) => entry.props.id)
  assert.deepEqual([ids(two.props.left), ids(two.props.middle), ids(two.props.right)], [['one', 'two', 'h'], [], ['tri']])
})

test('a picture with no public address is left out, and a team without a logo shows its name', () => {
  const html = renderNewsletterHtml(sample(), context({ logoUrl: null, pictureUrl: () => null }))
  assert.doesNotMatch(html, /<img src="https:\/\/api\.test\/assets/)
  assert.match(html, /<span style="font-size:23px;font-weight:700;">Acme Coffee<\/span>/)
})

test('a preview counts nothing and its footer links lead nowhere', () => {
  const preview = newsletterPreviewContext({
    language: 'cs', logoUrl: null, pictureUrl: () => null, postalAddress: '', previewText: '', subject: 'x',
    teamName: 'Acme',
  })
  const html = renderNewsletterHtml(sample(), preview)
  assert.match(html, /href="https:\/\/acme\.test\/order"/)
  assert.match(html, /href="#"[^>]*>Odhlásit se z tohoto seznamu</)
  assert.doesNotMatch(html, /width="1" height="1"/)
  assert.match(html, /<html lang="cs">/)
})

test('the plain text carries the same words and links', () => {
  const body = renderNewsletterText(sample(), context())
  assert.match(body, /October <news>/)
  assert.match(body, /see the menu \(https:\/\/api\.test\/c\/https%3A%2F%2Facme\.test%2Fmenu%3Fa%3D1%26b%3D2\)\./)
  assert.match(body, /Order: https:\/\/api\.test\/c\/https%3A%2F%2Facme\.test%2Forder/)
  assert.match(body, /Unsubscribe from this list: https:\/\/app\.test\/u\/TOKEN\n/)
  assert.doesNotMatch(body, /Right:/)
})

test('a button label is readable on a dark and on a light accent', () => {
  assert.equal(newsletterButtonTextColor('#4f46e5'), '#ffffff')
  assert.equal(newsletterButtonTextColor('#fde68a'), '#111827')
})

test('a draft names what it still needs, and a follow-up agent names where the choice came from', () => {
  const sender = { address: 'hello@acme.test', connectionId: '22222222-2222-4222-8222-222222222222', label: 'Hello' }
  assert.deepEqual(newsletterMissingSteps({ fromName: '', hasContent: false, listId: null, sender: null, subject: ' ' }),
    ['recipients', 'sender', 'subject', 'content'])
  assert.deepEqual(newsletterMissingSteps({ fromName: 'Acme', hasContent: true, listId: 'x', sender, subject: 'Hi' }), [])
  const followUp = { byList: { 'list-1': 'agent-list' }, defaultAgentId: 'agent-default' }
  assert.deepEqual(newsletterEffectiveAgent({ agentId: 'agent-own', listId: 'list-1' }, followUp),
    { agentId: 'agent-own', source: 'campaign' })
  assert.deepEqual(newsletterEffectiveAgent({ agentId: null, listId: 'list-1' }, followUp),
    { agentId: 'agent-list', source: 'list' })
  assert.deepEqual(newsletterEffectiveAgent({ agentId: null, listId: 'list-2' }, followUp),
    { agentId: 'agent-default', source: 'default' })
  assert.equal(newsletterEffectiveAgent({ agentId: null, listId: null }, { byList: {}, defaultAgentId: null }), null)
})
