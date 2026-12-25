import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_DEFAULT_STYLE,
  NEWSLETTER_EMAIL_METRICS as M,
  newNewsletterBlock,
  newsletterBlocks,
  type NewsletterBlock,
  type NewsletterEmailDocument,
} from '../newsletter-email.js'
import { newsletterEmailCanvas, type EmailCanvasBlock, type EmailCanvasNode } from '../newsletter-email-canvas.js'
import { canvasRichText, type CanvasAt } from '../newsletter-email-canvas-parts.js'
import { newsletterPreviewContext, renderNewsletterHtml } from '../newsletter-email-render.js'

// The phone's canvas beside the sent email: both read one document, so what a
// person sees in the app is what the mail app shows.

const WORDS = {
  answer: 'Answer', button: 'Press', caption: 'Caption', heading: 'Heading', label: 'Label', month: 'May', name: 'Name',
  question: 'Question?', role: 'Role', text: 'Some words',
}
const INPUT = { hasLogo: false, language: 'en-GB' as const, postalAddress: '1 High Street\nLeeds', teamName: 'Acme' }
const email = (content: NewsletterBlock[], style = {}): NewsletterEmailDocument =>
  ({ content, root: { props: { ...NEWSLETTER_DEFAULT_STYLE, ...style } } })
const canvas = (content: NewsletterBlock[], style = {}) => newsletterEmailCanvas(email(content, style), INPUT)

const under = (nodes: EmailCanvasNode[]): EmailCanvasNode[] => nodes.flatMap((node) => [node, ...under(
  node.kind === 'box' ? node.frame.nodes
    : node.kind === 'row' ? node.cells.flatMap((cell) => cell.frame.nodes)
      : node.kind === 'slot' ? node.blocks.flatMap((entry) => entry.nodes) : [],
)])
const held = (blocks: EmailCanvasBlock[]): EmailCanvasBlock[] => blocks.flatMap((entry) =>
  [entry, ...under(entry.nodes).flatMap((node) => (node.kind === 'slot' ? node.blocks : []))])
const words = (blocks: EmailCanvasBlock[]): string => blocks.flatMap((entry) => under(entry.nodes)).flatMap((node) =>
  (node.kind === 'text' ? node.paragraphs.flatMap((line) => line.runs.map((run) => run.text)) : node.kind === 'button' ? [node.label] : []))
  .join(' ').replaceAll('\u00a0', ' ')

test('every kind of block is drawn, with the words the sent email carries', () => {
  for (const type of NEWSLETTER_BLOCK_TYPES) {
    const entry = newNewsletterBlock(type, WORDS)
    const page = canvas([entry])
    assert.equal(page.blocks[0]?.id, entry.props.id)
    assert.ok((page.blocks[0]?.nodes.length ?? 0) > 0, type)
    const html = renderNewsletterHtml(email([entry]), newsletterPreviewContext({
      assetOrigin: 'https://app.test', language: 'en-GB', logoUrl: null, missingPictureUrl: 'https://app.test/none.png',
      pictureUrl: () => null, postalAddress: '', previewText: '', subject: '', teamName: 'Acme',
    }))
    const shown = words(page.blocks)
    for (const word of Object.values(WORDS)) assert.equal(shown.includes(word), html.includes(word), `${type}: ${word}`)
  }
})

test('a phone redraw survives being sent as JSON', () => {
  const page = canvas(NEWSLETTER_BLOCK_TYPES.map((type) => newNewsletterBlock(type, WORDS)))
  assert.deepEqual(JSON.parse(JSON.stringify(page)), page)
})

test('blocks in a section, its columns and a card keep their ids and their places say what they refuse', () => {
  const heading = (id: string): NewsletterBlock => ({ type: 'Heading', props: { align: 'left', id, level: 'h2', text: id } })
  const document = [{
    type: 'Section', props: { id: 'band', background: '#111827', blocks: [{
      type: 'Columns', props: { id: 'cols', layout: 'thirds', left: [heading('a')], middle: [{
        type: 'Card', props: { id: 'card', blocks: [heading('b')] },
      }], middleRight: [], right: [] },
    }] },
  }] as NewsletterBlock[]
  const page = canvas(document)
  assert.deepEqual([...new Set(held(page.blocks).map((entry) => entry.id))].sort(),
    newsletterBlocks(email(document)).map((entry) => entry.props.id).sort())
  const slots = new Map(page.blocks.flatMap((entry) => under(entry.nodes)).flatMap((node) =>
    (node.kind === 'slot' ? [[node.id, node.refuses] as const] : [])))
  assert.deepEqual(Object.fromEntries(slots), {
    'band:blocks': ['Section'], 'card:blocks': ['Columns', 'Section', 'Card'], 'cols:left': ['Columns', 'Section'],
    'cols:middle': ['Columns', 'Section'], 'cols:right': ['Columns', 'Section'],
  })
  // Words on the dark band are the ones that read there.
  const first = under(page.blocks[0]?.nodes ?? []).find((node) => node.kind === 'text')
  assert.equal(first?.kind === 'text' ? first.color : null, '#ffffff')
})

test('a band and a hero run edge to edge, a box keeps the margins', () => {
  const page = canvas([
    { type: 'Section', props: { id: 'band', background: '#e4e9f0', blocks: [] } },
    { type: 'Section', props: { id: 'box', background: '#e4e9f0', blocks: [], shape: 'box' } },
    newNewsletterBlock('Hero', WORDS), newNewsletterBlock('Heading', WORDS),
  ])
  assert.deepEqual(page.blocks.map((entry) => entry.wide), [true, false, true, false])
  const padding = page.blocks.slice(0, 2).map((entry) =>
    (entry.nodes[0]?.kind === 'box' ? [entry.nodes[0].frame.padding, entry.nodes[0].frame.phonePadding] : null))
  assert.deepEqual(padding, [
    [[24, M.cardPadding, 24, M.cardPadding], [24, M.cardPaddingPhone, 24, M.cardPaddingPhone]],
    [[24, M.box.paddingX, 24, M.box.paddingX], [24, M.cardPaddingPhone, 24, M.cardPaddingPhone]],
  ])
})

const AT: CanvasAt = {
  available: 536, flush: false, language: 'en-GB', logo: false, style: NEWSLETTER_DEFAULT_STYLE, surface: '#ffffff',
  teamName: 'Acme', text: '#1f2937',
}

test('rich text keeps its marks, spaces, lists and links', () => {
  const read = canvasRichText('<p>One <strong>bold</strong> &amp; <a href="https://a.test">link</a></p>'
    + '<ul><li><p>first</p></li><li>second</li></ul><ol><li><p>third</p></li></ol>'
    + '<blockquote><p style="text-align: center;">said<br>twice</p></blockquote><p></p>', AT)
  assert.deepEqual(read, [
    { before: 0, indent: 0, runs: [
      { text: 'One ' }, { text: 'bold', weight: 700 }, { text: ' & ' }, { color: '#4f46e5', text: 'link', underline: true },
    ] },
    { before: 12, indent: 24, marker: '•', runs: [{ text: 'first' }] },
    { before: 4, indent: 24, marker: '•', runs: [{ text: 'second' }] },
    { before: 12, indent: 24, marker: '1.', runs: [{ text: 'third' }] },
    { align: 'center', before: 12, indent: 12, quote: true, runs: [{ text: 'said' }, { text: '\n' }, { text: 'twice' }] },
  ])
  assert.deepEqual(canvasRichText('', AT), [{ before: 0, indent: 0, runs: [] }])
})

test('shares of a row and its gaps make a whole', () => {
  for (const type of ['Columns', 'Gallery', 'Products', 'Pricing'] as const) {
    const row = under(canvas([newNewsletterBlock(type, WORDS)]).blocks[0]?.nodes ?? []).find((node) => node.kind === 'row')
    assert.ok(row?.kind === 'row', type)
    const total = row.cells.reduce((sum, cell) => sum + cell.size, row.gapShare * (row.cells.length - 1))
    assert.ok(Math.abs(total - 1) < 0.001, `${type}: ${total}`)
  }
})
