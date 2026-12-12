import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_DEFAULT_STYLE,
  NewsletterEmailDocumentSchema,
  newsletterBlocks,
  newsletterColumnSides,
  newsletterColumnsFor,
  type NewsletterBlock,
  type NewsletterBlockType,
  type NewsletterEmailDocument,
  type NewsletterLeafBlock,
} from '../newsletter-email.js'
import {
  findNewsletterBlock,
  insertNewsletterBlock,
  locateNewsletterBlock,
  moveNewsletterBlock,
  newsletterSlotHolds,
  removeNewsletterBlock,
  updateNewsletterBlock,
  type NewsletterSlot,
} from '../newsletter-email-edit.js'
import { renderNewsletterHtml, renderNewsletterText, type NewsletterRenderContext } from '../newsletter-email-render.js'

// Where a block may sit (docs/standards/newsletter.md → "The email"): a
// Section only in the email itself, Columns in four places at most, a Card of
// single blocks wherever a single block goes — and how columns are drawn.

const text = (id: string, words = id): NewsletterLeafBlock => ({ type: 'Text', props: { id, html: `<p>${words}</p>` } })
const ids = (list: readonly NewsletterBlock[]) => list.map((entry) => entry.props.id)

/** A band holding four columns, a card in one of them; a card in the email itself below. */
const email = (): NewsletterEmailDocument => NewsletterEmailDocumentSchema.parse({
  content: [
    { type: 'Section', props: { id: 'band', background: '#eef1f5', blocks: [{
      type: 'Columns',
      props: {
        id: 'four', layout: 'quarters', left: [text('a')], middle: [text('b')],
        middleRight: [{ type: 'Card', props: { id: 'held', background: '#ffffff', blocks: [text('c')] } }],
        right: [text('d')],
      },
    }] } },
    { type: 'Card', props: { id: 'card', blocks: [text('e'), { type: 'Divider', props: { id: 'rule' } }] } },
    text('f'),
  ],
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
})

const SLOTS: Record<NewsletterSlot['container'], NewsletterSlot> = {
  card: { container: 'card', id: 'card' },
  column: { container: 'column', id: 'four', side: 'middleRight' },
  root: { container: 'root' },
  section: { container: 'section', id: 'band' },
}

test('the kind of place decides what it holds', () => {
  const holds = (container: NewsletterSlot['container']) =>
    NEWSLETTER_BLOCK_TYPES.filter((type) => !newsletterSlotHolds({ container }, type))
  assert.deepEqual(holds('root'), [])
  assert.deepEqual(holds('section'), ['Section'])
  assert.deepEqual(holds('column'), ['Columns', 'Section'])
  assert.deepEqual(holds('card'), ['Columns', 'Section', 'Card'])
  // What the edits refuse, the stored email refuses too.
  const nested = (container: NewsletterSlot['container'], type: NewsletterBlockType) => {
    const document = email()
    const block = type === 'Section' ? { type, props: { id: 'x', background: '#ffffff', blocks: [] } }
      : type === 'Card' ? { type, props: { id: 'x', blocks: [] } }
        : { type, props: { id: 'x', layout: 'equal', left: [], middle: [], middleRight: [], right: [] } }
    const holder = container === 'card' ? document.content[1] : container === 'section' ? document.content[0] : null
    if (holder?.type === 'Card' || holder?.type === 'Section') (holder.props.blocks as unknown[]).push(block)
    else if (container === 'column') {
      const four = findNewsletterBlock(document, 'four')
      assert.ok(four?.type === 'Columns')
      ;(four.props.left as unknown[]).push(block)
    }
    return NewsletterEmailDocumentSchema.safeParse(document).success
  }
  for (const container of ['section', 'column', 'card'] as const) {
    for (const type of ['Section', 'Columns', 'Card'] as const) {
      assert.equal(nested(container, type), newsletterSlotHolds({ container }, type), `${type} in a ${container}`)
    }
  }
})

test('blocks go into a Card and into every one of four columns, and come out again', () => {
  const original = email()
  for (const [container, slot] of Object.entries(SLOTS)) {
    const added = insertNewsletterBlock(original, text('new'), { index: 0, slot })
    assert.notEqual(added, original, container)
    assert.deepEqual(locateNewsletterBlock(added, 'new'), { index: 0, slot }, container)
    assert.ok(NewsletterEmailDocumentSchema.safeParse(added).success, container)
  }
  // A Card goes in the email, a band and a column, never in a Card.
  const card = (id: string): NewsletterBlock => ({ type: 'Card', props: { id, blocks: [text(`${id}-text`)] } })
  for (const slot of [SLOTS.root, SLOTS.section, SLOTS.column]) {
    assert.notEqual(insertNewsletterBlock(original, card('another'), { index: 0, slot }), original, slot.container)
  }
  assert.equal(insertNewsletterBlock(original, card('another'), { index: 0, slot: SLOTS.card }), original)

  // Out of a card in a column, into the card in the email; then out to the email itself.
  const across = moveNewsletterBlock(original, 'c', { index: 1, slot: SLOTS.card })
  assert.deepEqual(ids((findNewsletterBlock(across, 'card') as Extract<NewsletterBlock, { type: 'Card' }>).props.blocks), ['e', 'c', 'rule'])
  assert.deepEqual(ids((findNewsletterBlock(across, 'held') as Extract<NewsletterBlock, { type: 'Card' }>).props.blocks), [])
  const out = moveNewsletterBlock(across, 'c', { index: 0, slot: SLOTS.root })
  assert.deepEqual(ids(out.content), ['c', 'band', 'card', 'f'])
  // The whole card in the column moves with what it holds.
  const moved = moveNewsletterBlock(original, 'held', { index: 0, slot: { container: 'column', id: 'four', side: 'left' } })
  const four = findNewsletterBlock(moved, 'four')
  assert.ok(four?.type === 'Columns')
  assert.deepEqual([ids(four.props.left), ids(four.props.middleRight)], [['held', 'a'], []])
  assert.equal(findNewsletterBlock(moved, 'c')?.type, 'Text')
  // Removing a Card removes what it holds.
  assert.deepEqual(newsletterBlocks(removeNewsletterBlock(original, 'card')).map((entry) => entry.props.id),
    ['band', 'four', 'a', 'b', 'held', 'c', 'd', 'f'])
})

test('a block is never moved into itself or into what it holds', () => {
  const original = email()
  const refused: Array<[string, NewsletterSlot]> = [
    ['card', { container: 'card', id: 'card' }],
    ['held', { container: 'card', id: 'held' }],
    ['four', { container: 'column', id: 'four', side: 'left' }],
    ['band', { container: 'section', id: 'band' }],
    ['band', { container: 'column', id: 'four', side: 'right' }],
    ['band', { container: 'card', id: 'held' }],
    ['four', { container: 'card', id: 'held' }],
  ]
  for (const [id, slot] of refused) {
    assert.equal(moveNewsletterBlock(original, id, { index: 0, slot }), original, `${id} into ${JSON.stringify(slot)}`)
  }
  // A place that is not there is no place to go.
  assert.equal(moveNewsletterBlock(original, 'a', { index: 0, slot: { container: 'card', id: 'gone' } }), original)
  assert.equal(insertNewsletterBlock(original, text('new'), { index: 0, slot: { container: 'section', id: 'card' } }), original)
})

test('four columns fall to three, two and one place without losing a block', () => {
  const held = { left: ['a'], middle: ['b'], middleRight: ['c'], right: ['d'] }
  assert.deepEqual(newsletterColumnsFor('quarters', held), held)
  assert.deepEqual(newsletterColumnsFor('thirds', held), { left: ['a'], middle: ['b', 'c'], middleRight: [], right: ['d'] })
  assert.deepEqual(newsletterColumnsFor('equal', held), { left: ['a', 'b', 'c'], middle: [], middleRight: [], right: ['d'] })
  assert.deepEqual(newsletterColumnSides('quarters'), ['left', 'middle', 'middleRight', 'right'])
  assert.deepEqual(newsletterColumnSides('thirds'), ['left', 'middle', 'right'])
  assert.deepEqual(newsletterColumnSides('narrowRight'), ['left', 'right'])

  const three = findNewsletterBlock(updateNewsletterBlock(email(), 'four', { layout: 'thirds', middleRight: [] }), 'four')
  assert.ok(three?.type === 'Columns')
  assert.deepEqual([ids(three.props.middle), three.props.middleRight], [['b', 'held'], []])
  // What a column holds is never changed through its settings: the blocks named here are ignored.
  assert.deepEqual(ids(three.props.left), ['a'])

  // A stored email from before four columns has no `middleRight`, and stays valid.
  type Loose = { content: Array<{ props: { blocks?: Array<{ props: Record<string, unknown> }> } }> }
  const stored = JSON.parse(JSON.stringify(email())) as Loose
  const columns = stored.content[0]?.props.blocks?.[0]
  assert.ok(columns)
  columns.props['layout'] = 'thirds'
  columns.props['middle'] = []
  delete columns.props['middleRight']
  const parsed = NewsletterEmailDocumentSchema.parse(stored)
  const kept = findNewsletterBlock(parsed, 'four')
  assert.ok(kept?.type === 'Columns')
  assert.deepEqual(kept.props.middleRight, [])
  // Only four columns hold blocks in the second middle place.
  columns.props['middleRight'] = [text('stray')]
  assert.equal(NewsletterEmailDocumentSchema.safeParse(stored).success, false)
})

const context: NewsletterRenderContext = {
  language: 'en-GB', logoUrl: null, openPixelUrl: null, pictureUrl: () => 'https://api.test/assets/p', postalAddress: '',
  previewText: '', subject: 'Columns', teamName: 'Acme', trackLink: (url) => url, unsubscribeAllUrl: null, unsubscribeUrl: null,
}

const PICTURE = '11111111-1111-4111-8111-111111111111'
const picture = (id: string): NewsletterLeafBlock => ({
  type: 'Picture', props: { id, align: 'center', alt: id, link: '', pictureId: PICTURE, width: 'full' },
})

const drawn = (columns: Partial<Extract<NewsletterBlock, { type: 'Columns' }>['props']>): string =>
  renderNewsletterHtml(NewsletterEmailDocumentSchema.parse({
    content: [{ type: 'Columns', props: { id: 'cols', layout: 'equal', left: [], middle: [], middleRight: [], right: [], ...columns } }],
    root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
  }), context)

test('quarters are four equal columns with a gap cell between each, and stack on a phone', () => {
  const html = drawn({ layout: 'quarters', left: [text('one')], middle: [text('two')], middleRight: [text('three')], right: [text('four')] })
  // The card is 536 pixels inside its margins; three gaps of 20 leave 119 a column: 22.2% of the row each.
  assert.equal(html.match(/<td class="nl-col" width="22\.2%" valign="top" style="width:22\.2%;">/g)?.length, 4)
  assert.equal(html.match(/<td class="nl-gap" width="3\.73%"/g)?.length, 3)
  assert.match(html, />one<\/p>.*>two<\/p>.*>three<\/p>.*>four<\/p>/s)
  assert.match(html, /\.nl-gap\{display:block !important;width:100% !important;height:16px !important;\}/)
  assert.deepEqual(renderNewsletterText(NewsletterEmailDocumentSchema.parse({
    content: [{ type: 'Columns', props: { id: 'cols', layout: 'quarters', left: [text('one')], middle: [text('two')],
      middleRight: [text('three')], right: [text('four')] } }],
    root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
  }), context).split('\n\n').slice(0, 4), ['one', 'two', 'three', 'four'])
})

test('flipped columns run right to left on a desktop and stack as written on a phone', () => {
  const html = drawn({ flip: true, left: [picture('first')], right: [text('words')] })
  assert.match(html, /<table role="presentation" cellpadding="0" cellspacing="0" border="0" dir="rtl" width="100%">/)
  // Each column reads left to right inside, and the picture written first is first in the markup a phone stacks.
  assert.equal(html.match(/<td class="nl-col" dir="ltr"/g)?.length, 2)
  assert.match(html, /alt="first".*>words<\/p>/s)
  assert.doesNotMatch(drawn({ left: [picture('first')], right: [text('words')] }), /dir="/)
})

test('columns paired on a phone go two across, kept ones stay side by side', () => {
  const pair = drawn({ layout: 'quarters', phone: 'pair', left: [text('a')], middle: [text('b')], middleRight: [text('c')], right: [text('d')] })
  assert.equal(pair.match(/<td class="nl-col-pair"/g)?.length, 4)
  // Two across has no gap cell between them on a phone: the pair's own padding is the gap.
  assert.equal(pair.match(/<td class="nl-gap-none"/g)?.length, 3)
  assert.match(pair, /\.nl-col-pair\{display:inline-block !important;width:50% !important;/)
  const keep = drawn({ phone: 'keep', left: [text('a')], right: [text('b')] })
  assert.doesNotMatch(keep, /<td class="nl-(col|gap)/)
  assert.match(keep, /<td width="48\.13%" valign="top" style="width:48\.13%;">/)
})

test('columns drawn as cards keep their gaps, their own colour and outline, and their room inside', () => {
  const html = drawn({ cellBackground: '#1e293b', cellBorder: '#334155', valign: 'middle', left: [picture('inside')], right: [text('words')] })
  assert.match(html, new RegExp(String.raw`<table [^>]*width="100%" style="border-collapse:separate;"><tr><td class="nl-col nl-cell" width="48\.13%" valign="middle" bgcolor="#1e293b"`))
  assert.match(html, new RegExp(String.raw`style="width:48\.13%;background:#1e293b;border:1px solid #334155;border-radius:8px;padding:16px;color:#ffffff;">`))
  assert.equal(html.match(/<td class="nl-gap"/g)?.length, 1)
  // 258 pixels a column, less its padding and outline: a full picture is 224 wide, and fills a phone.
  assert.match(html, /<table class="nl-pic" [^>]*width="224"/)
  // A picture too narrow to fill a phone keeps its size there.
  const narrow = drawn({ layout: 'quarters', left: [picture('small')] })
  assert.match(narrow, /<table role="presentation"[^>]*width="119"/)
  assert.doesNotMatch(narrow, /class="nl-pic"/)
})
