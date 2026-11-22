import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NEWSLETTER_DEFAULT_STYLE,
  NEWSLETTER_EMAIL_LIMITS,
  NEWSLETTER_LIMITS,
  NEWSLETTER_RICH_TEXT,
  type NewsletterEmailDocument,
} from '@nessie/schemas'

import { NewsletterError } from '../src/newsletter-errors.js'
import {
  prepareNewsletterContent,
  sanitizeNewsletterDocument,
  sanitizeNewsletterRichText,
} from '../src/newsletter-sanitize.js'

const clean = sanitizeNewsletterRichText

const document = (html: string, columnHtml = '<p>side</p>'): NewsletterEmailDocument => ({
  content: [
    { props: { align: 'left', id: 'heading', level: 'h1', text: 'A <b>plain</b> heading' }, type: 'Heading' },
    { props: { html, id: 'text' }, type: 'Text' },
    {
      props: {
        id: 'columns',
        layout: 'equal',
        left: [{ props: { html: columnHtml, id: 'left-text' }, type: 'Text' }],
        middle: [],
        right: [{ props: { align: 'center', id: 'button', label: 'Go', url: 'https://acme.test' }, type: 'Button' }],
      },
      type: 'Columns',
    },
    {
      props: { background: '#1e293b', blocks: [{ props: { html: columnHtml, id: 'band-text' }, type: 'Text' }], id: 'band' },
      type: 'Section',
    },
  ],
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
})

test('rich text keeps what the contract allows and loses everything else', () => {
  assert.equal(
    clean('<p style="text-align:center">Dobrý den, <strong>světe</strong> <em>こんにちは</em> <u>u</u><s>s</s> 🎉</p>'),
    '<p style="text-align:center">Dobrý den, <strong>světe</strong> <em>こんにちは</em> <u>u</u><s>s</s> 🎉</p>',
  )
  assert.equal(clean('<ul><li>one</li></ul><ol><li><p>two</p></li></ol><blockquote>said</blockquote>line<br>next'),
    '<ul><li>one</li></ul><ol><li><p>two</p></li></ol><blockquote>said</blockquote>line<br />next')
  // A tag outside the list loses its markup and keeps its words; what can run or load loses both.
  assert.equal(clean('<h1>Heading</h1><div><span class="x">span</span></div><img src="https://x.test/p.png">'), 'Headingspan')
  assert.equal(clean('<script>alert(1)</script><style>p{color:red}</style><p onclick="steal()">a & b < c</p>'),
    '<p>a &amp; b &lt; c</p>')
  assert.equal(clean('<iframe src="https://evil.test"></iframe><svg><script>1</script></svg><!-- hidden --><p>kept</p>'),
    '<p>kept</p>')
  // Every allowed tag survives a pass, so the list in the contract is the list enforced.
  for (const tag of NEWSLETTER_RICH_TEXT.tags) {
    const markup = tag === 'br' ? 'a<br />b' : `<${tag}>x</${tag}>`
    assert.equal(clean(markup), markup, tag)
  }
})

test('a link is a web, mail or phone address and carries nothing but where it leads', () => {
  assert.equal(clean('<a href="https://acme.test/?a=1&b=2" target="_blank" rel="x" onclick="y()">menu</a>'),
    '<a href="https://acme.test/?a=1&amp;b=2">menu</a>')
  assert.equal(clean('<a href="mailto:hello@acme.test">write</a> <a href="tel:+420123456789">call</a>'),
    '<a href="mailto:hello@acme.test">write</a> <a href="tel:+420123456789">call</a>')
  for (const href of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>x</b>', 'vbscript:x',
    '//evil.test/path', 'ftp://files.test/a', ' javascript:alert(1)']) {
    assert.equal(clean(`<a href="${href}">words</a>`), '<a>words</a>', href)
  }
  assert.deepEqual([...NEWSLETTER_RICH_TEXT.schemes], ['http', 'https', 'mailto', 'tel'])
})

test('a paragraph keeps where its text sits and no other style', () => {
  for (const align of NEWSLETTER_RICH_TEXT.styles.p['text-align']) {
    assert.equal(clean(`<p style="text-align: ${align}">x</p>`), `<p style="text-align:${align}">x</p>`)
  }
  assert.equal(clean('<p style="text-align:justify">x</p>'), '<p>x</p>')
  assert.equal(clean('<p style="text-align:center; position:fixed; background:url(https://evil.test/p.gif)">x</p>'),
    '<p style="text-align:center">x</p>')
  assert.equal(clean('<p style="text-align:center;}body{display:none">x</p>'), '<p style="text-align:center">x</p>')
  // The style belongs to a paragraph: on anything else it goes.
  assert.equal(clean('<li style="text-align:center">x</li>'), '<li>x</li>')
})

test('a document is reduced block by block, inside columns and bands too, and a second pass changes nothing', () => {
  const reduced = sanitizeNewsletterDocument(document(
    '<p>Hello<script>x()</script> <a href="javascript:x()">there</a></p>',
    '<p style="color:red">side<img src=x onerror=alert(1)></p>',
  ))
  const [heading, text, columns, band] = reduced.content
  // A heading is words, drawn escaped by the renderer; only rich text is markup.
  assert.ok(heading?.type === 'Heading' && heading.props.text === 'A <b>plain</b> heading')
  assert.ok(text?.type === 'Text' && text.props.html === '<p>Hello <a>there</a></p>')
  assert.ok(columns?.type === 'Columns')
  const side = columns.props.left[0]
  assert.ok(side?.type === 'Text' && side.props.html === '<p>side</p>')
  assert.deepEqual(columns.props.right[0]?.props, { align: 'center', id: 'button', label: 'Go', url: 'https://acme.test' })
  assert.ok(band?.type === 'Section')
  const inBand = band.props.blocks[0]
  assert.ok(inBand?.type === 'Text' && inBand.props.html === '<p>side</p>')
  assert.deepEqual(sanitizeNewsletterDocument(reduced), reduced)
})

test('every Text block is reduced wherever it sits: in a Card, in each of four columns, in a card in a column', () => {
  const dirty = '<p onclick="x()">kept<script>gone()</script></p>'
  const text = (id: string) => ({ props: { html: dirty, id }, type: 'Text' as const })
  const reduced = prepareNewsletterContent({
    content: [
      { props: { blocks: [text('in-card')], id: 'card' }, type: 'Card' },
      {
        props: {
          id: 'columns', layout: 'quarters', left: [text('one')], middle: [text('two')], middleRight: [text('three')],
          right: [{ props: { blocks: [text('four')], id: 'held' }, type: 'Card' }],
        },
        type: 'Columns',
      },
      { props: { background: '#ffffff', blocks: [{ props: { blocks: [text('in-band')], id: 'band-card' }, type: 'Card' }], id: 'band' },
        type: 'Section' },
      // An element's words are plain text, never markup: they are left as they were written, to be escaped when drawn.
      { props: { align: 'left', id: 'badge', text: '<b>New</b>' }, type: 'Badge' },
    ],
    root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
  })
  const html: Record<string, string> = {}
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(walk); return }
    if (!value || typeof value !== 'object') return
    const block = value as { props?: Record<string, unknown>; type?: string }
    if (block.type === 'Text' && typeof block.props?.['html'] === 'string') html[String(block.props['id'])] = block.props['html']
    Object.values(block.props ?? value).forEach(walk)
  }
  walk(reduced.content)
  assert.deepEqual(html, {
    four: '<p>kept</p>', 'in-band': '<p>kept</p>', 'in-card': '<p>kept</p>', one: '<p>kept</p>', three: '<p>kept</p>',
    two: '<p>kept</p>',
  })
  const badge = reduced.content[3]
  assert.ok(badge?.type === 'Badge' && badge.props.text === '<b>New</b>')
  assert.deepEqual(sanitizeNewsletterDocument(reduced), reduced)
})

test('a stored email is parsed, reduced and inside the limits, or refused whole', () => {
  const prepared = prepareNewsletterContent({
    ...document('<p>ok<script>no</script></p>'),
    // What a builder leaves beside the document is not part of the email.
    zones: { stray: [] },
  })
  assert.deepEqual(Object.keys(prepared).sort(), ['content', 'root'])
  assert.ok(prepared.content[1]?.type === 'Text' && prepared.content[1].props.html === '<p>ok</p>')

  const refused = (input: unknown) => assert.throws(() => prepareNewsletterContent(input),
    (error) => error instanceof NewsletterError && error.code === 'VALIDATION_ERROR' && error.status === 400)
  refused({ content: 'not blocks', root: { props: NEWSLETTER_DEFAULT_STYLE } })
  refused({ ...document('<p>x</p>'), root: { props: { ...NEWSLETTER_DEFAULT_STYLE, fontFamily: 'Not A Real Family' } } })
  refused({ ...document('<p>x</p>'), content: [{ props: { id: 'x' }, type: 'Script' }] })
  // Escaping lengthens a bare ampersand: a block at its limit must not slip past it reduced.
  refused(document('&'.repeat(NEWSLETTER_EMAIL_LIMITS.textCharacters)))
  // Many blocks each inside their own limit can still be more than one email stores.
  const filler = `<p>${'x'.repeat(NEWSLETTER_EMAIL_LIMITS.textCharacters - 7)}</p>`
  const blocks = Math.ceil(NEWSLETTER_LIMITS.contentBytes / NEWSLETTER_EMAIL_LIMITS.textCharacters) + 1
  refused({
    content: Array.from({ length: blocks }, (_, index) => ({ props: { html: filler, id: `text-${index}` }, type: 'Text' })),
    root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
  })
})
