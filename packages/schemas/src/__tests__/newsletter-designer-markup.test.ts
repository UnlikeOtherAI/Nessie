import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isNewsletterLinkAddress,
  newsletterHtmlToMarkup,
  newsletterMarkupToHtml,
  newsletterRichTextAlign,
} from '../newsletter-designer-markup.js'
import { NEWSLETTER_RICH_TEXT } from '../newsletter-email.js'

// The designer's markup (docs/standards/newsletter.md → "Agents"): what a
// model writes becomes only the rich text an email may hold, and what an
// email holds reads back as the same markup.

/** Every tag and attribute a piece of rich text uses. */
const used = (html: string) => ({
  tags: [...new Set([...html.matchAll(/<\/?([a-z0-9]+)/gi)].map((match) => (match[1] ?? '').toLowerCase()))],
  attributes: [...html.matchAll(/<([a-z0-9]+)\s+([a-z-]+)=/gi)].map((match) => `${match[1]}.${match[2]}`),
})

test('paragraphs, line breaks, lists and a quotation', () => {
  assert.equal(
    newsletterMarkupToHtml('New beans are in.\nCome and taste them.\n\nOpen every day.'),
    '<p>New beans are in.<br>Come and taste them.</p><p>Open every day.</p>',
  )
  assert.equal(
    newsletterMarkupToHtml('This week:\n- Ethiopia\n- Kenya\n* Colombia\n\n1. Grind\n2. Pour\n3) Wait'),
    '<p>This week:</p><ul><li>Ethiopia</li><li>Kenya</li><li>Colombia</li></ul><ol><li>Grind</li><li>Pour</li><li>Wait</li></ol>',
  )
  assert.equal(
    newsletterMarkupToHtml('> The best cup in town.\n> A regular'),
    '<blockquote><p>The best cup in town.<br>A regular</p></blockquote>',
  )
  assert.equal(newsletterMarkupToHtml('  \n\n  '), '')
})

test('bold, italic and links, in any order and inside each other', () => {
  assert.equal(
    newsletterMarkupToHtml('**Free** delivery *this week* at [our shop](https://acme.example/shop?a=1&b=2).'),
    '<p><strong>Free</strong> delivery <em>this week</em> at <a href="https://acme.example/shop?a=1&amp;b=2">our shop</a>.</p>',
  )
  assert.equal(
    newsletterMarkupToHtml('[**Book** a table](https://acme.example/book) or [write](mailto:hi@acme.example) or [call](tel:+420123456789)'),
    '<p><a href="https://acme.example/book"><strong>Book</strong> a table</a> or <a href="mailto:hi@acme.example">write</a> '
    + 'or <a href="tel:+420123456789">call</a></p>',
  )
  // An address is never read as markup, and arithmetic is not emphasis.
  assert.equal(
    newsletterMarkupToHtml('[menu](https://acme.example/a*b*c) and 2 * 3 * 4 = 24'),
    '<p><a href="https://acme.example/a*b*c">menu</a> and 2 * 3 * 4 = 24</p>',
  )
  assert.equal(newsletterMarkupToHtml('**bold** opens the line'), '<p><strong>bold</strong> opens the line</p>')
})

test('what is not allowed arrives as plain words', () => {
  // A tag a model writes is text, never markup.
  assert.equal(
    newsletterMarkupToHtml('<script>alert("x")</script> & <b>bold</b>'),
    '<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;b&gt;bold&lt;/b&gt;</p>',
  )
  // An address with another scheme is not a link: its words stay.
  assert.equal(newsletterMarkupToHtml('[press here](javascript:alert(1))'), '<p>press here)</p>')
  assert.equal(newsletterMarkupToHtml('[the file](file:///etc/passwd) [site](www.acme.example)'), '<p>the file site</p>')
  for (const address of ['https://a.example', 'HTTP://a.example', 'mailto:a@b.example', 'tel:+1']) {
    assert.ok(isNewsletterLinkAddress(address), address)
  }
  for (const address of ['javascript:alert(1)', 'data:text/html,x', 'www.a.example', 'https://', '']) {
    assert.ok(!isNewsletterLinkAddress(address), address)
  }
  // Whatever it is given, it uses only the tags and attributes an email may hold.
  const everything = newsletterMarkupToHtml(
    '# Title\n\nText **b** *i* [l](https://a.example)\n- one\n\n1. a\n2. b\n\n> q\n\n<img src=x onerror=1>', 'center',
  )
  const { attributes, tags } = used(everything)
  for (const tag of tags) assert.ok((NEWSLETTER_RICH_TEXT.tags as readonly string[]).includes(tag), tag)
  assert.deepEqual([...new Set(attributes)].sort(), ['a.href', 'p.style'])
})

test('a sentence that begins with a date is not a numbered list, in any language', () => {
  assert.equal(newsletterMarkupToHtml('10. října otevíráme novou pražírnu.'), '<p>10. října otevíráme novou pražírnu.</p>')
  assert.equal(newsletterMarkupToHtml('1. Januar: wir öffnen wieder.'), '<p>1. Januar: wir öffnen wieder.</p>')
  // Beside other lines it stays in their paragraph.
  assert.equal(
    newsletterMarkupToHtml('Otevíráme\n10. října v 9:00'),
    '<p>Otevíráme<br>10. října v 9:00</p>',
  )
  // A list counts from one and has a second item.
  assert.equal(newsletterMarkupToHtml('3. Third\n4. Fourth'), '<p>3. Third<br>4. Fourth</p>')
  assert.equal(newsletterMarkupToHtml('1. První\n2. Druhý'), '<ol><li>První</li><li>Druhý</li></ol>')
})

test('words in any script pass through whole', () => {
  assert.equal(
    newsletterMarkupToHtml('**新しい豆**が入りました。\n\n- エチオピア\n- ケニア'),
    '<p><strong>新しい豆</strong>が入りました。</p><ul><li>エチオピア</li><li>ケニア</li></ul>',
  )
  assert.equal(newsletterMarkupToHtml('Příliš žluťoučký *kůň* úpěl 😀'), '<p>Příliš žluťoučký <em>kůň</em> úpěl 😀</p>')
})

test('a paragraph sits where the block says; lists and quotations keep left', () => {
  assert.equal(
    newsletterMarkupToHtml('One\n\n- item\n\nTwo', 'center'),
    '<p style="text-align: center">One</p><ul><li>item</li></ul><p style="text-align: center">Two</p>',
  )
  assert.equal(newsletterMarkupToHtml('One', 'left'), '<p>One</p>')
  assert.equal(newsletterRichTextAlign('<p style="text-align: center">One</p><p style="text-align:center">Two</p>'), 'center')
  assert.equal(newsletterRichTextAlign('<p>One</p><p>Two</p>'), 'left')
  assert.equal(newsletterRichTextAlign('<p style="text-align: right">One</p><p>Two</p>'), null)
  assert.equal(newsletterRichTextAlign('<ul><li>only a list</li></ul>'), null)
})

test('rich text reads back as the markup that makes it', () => {
  const markup = [
    'New **beans** are *in*.\nCome and taste them.',
    '- Ethiopia\n- Kenya',
    '1. Grind\n2. Pour',
    '> The best cup in town.',
    'More at [our shop](https://acme.example/shop?a=1&b=2).',
  ].join('\n\n')
  const html = newsletterMarkupToHtml(markup)
  assert.equal(newsletterHtmlToMarkup(html), markup)
  assert.equal(newsletterMarkupToHtml(newsletterHtmlToMarkup(html)), html)
})

test('what an editor writes reads as markup too', () => {
  // Paragraphs inside list items, as a rich-text editor makes them; underlined and struck words keep their marks.
  assert.equal(
    newsletterHtmlToMarkup('<ul><li><p>One</p></li><li><p>Two <u>under</u> <s>gone</s></p></li></ul><p>After&nbsp;&amp; all</p>'),
    '- One\n- Two __under__ ~~gone~~\n\nAfter & all',
  )
  assert.equal(
    newsletterHtmlToMarkup('<p style="text-align: center">Dear <b>Jana</b>,<br/>welcome.</p><blockquote><p>Quote one</p><p>Quote two</p></blockquote>'),
    'Dear **Jana**,\nwelcome.\n\n> Quote one\n\n> Quote two',
  )
  // A list inside an item is one list: the markup has one level.
  assert.equal(
    newsletterHtmlToMarkup('<ol><li>First<ul><li>inner</li></ul></li><li>Second</li></ol>'),
    '1. First\n- inner\n2. Second',
  )
  assert.equal(newsletterHtmlToMarkup(''), '')
  assert.equal(newsletterHtmlToMarkup('<p></p><p>   </p>'), '')
})
