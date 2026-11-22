import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NEWSLETTER_AUTHORED_SETTINGS,
  NewsletterAuthoredBlockSchema,
  StyleArgsSchema,
} from '../newsletter-designer-authored.js'
import {
  newsletterBlocksFromAuthored,
  newsletterDesignerView,
  runNewsletterDesignerCall,
  type NewsletterDesignerContext,
} from '../newsletter-designer.js'
import type { NewsletterDesignerState } from '../newsletter-designer-operations.js'
import { NEWSLETTER_DESIGNER_TOOLS } from '../newsletter-designer-tools.js'
import {
  NEWSLETTER_BADGE_SHAPES,
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_COLUMN_SIDES,
  NEWSLETTER_DEFAULT_BAND,
  NEWSLETTER_DEFAULT_STYLE,
  NEWSLETTER_ELEMENT_TYPES,
  NEWSLETTER_SECTION_SHAPES,
  NewsletterEmailDocumentSchema,
  type NewsletterBlockType,
  type NewsletterEmailDocument,
} from '../newsletter-email.js'
import { findNewsletterBlock } from '../newsletter-email-edit.js'
import { NEWSLETTER_STOCK_INDUSTRIES } from '../newsletter-stock.js'

// The designer's written form of a block (docs/standards/newsletter.md →
// "Agents"): what a model leaves out is filled in as the canvas would, `null`
// takes a choice back, and the tool schema a model is offered is read off the
// contract, so it names every kind and setting there is.

const LISTED = '11111111-1111-4111-8111-111111111111'

const email = (): NewsletterEmailDocument => NewsletterEmailDocumentSchema.parse({
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE, buttonShape: 'pill', cardColor: '#fffaf5', headingFontFamily: 'Lora' } },
  content: [
    { type: 'Heading', props: { id: 'title', align: 'left', color: '#b45309', level: 'h1', text: 'News' } },
    { type: 'Card', props: { id: 'card', background: '#f3ead8', border: '#d6c7a7', padding: 'lg', blocks: [
      { type: 'Text', props: { id: 'hours', html: '<p>Open daily</p>' } },
    ] } },
    { type: 'Columns', props: { id: 'four', layout: 'quarters', cellBackground: '#f1f5f9', flip: true,
      left: [], middle: [], middleRight: [], right: [] } },
    { type: 'Hero', props: { id: 'hero', align: 'center', alt: '', buttonLabel: '', buttonUrl: '', heading: 'Hi', height: 'md',
      pictureId: null, position: 'bottom', shade: 'dark', stockId: 'food/hero-1', strength: 'lg', text: '' } },
  ],
})

const state = (): NewsletterDesignerState => ({ document: email(), previewText: '', subject: 'News' })
const context = (): NewsletterDesignerContext => {
  let made = 0
  return { newId: (type: NewsletterBlockType) => `${type}-${made += 1}`, pictureIds: new Set([LISTED]) }
}
const made = (name: string, args: unknown) => {
  const result = runNewsletterDesignerCall(name, args, state(), context())
  return result.ok ? result : assert.fail(`refused: ${result.reason}`)
}
const refused = (name: string, args: unknown): string => {
  const result = runNewsletterDesignerCall(name, args, state(), context())
  return result.ok ? assert.fail(`not refused: ${JSON.stringify(result.operation)}`) : result.reason
}
const stored = (block: unknown) => {
  let made = 0
  return newsletterBlocksFromAuthored([NewsletterAuthoredBlockSchema.parse(block)], (type) => `${type}-${made += 1}`)[0]
}

test('what a writer leaves out is what the canvas would have chosen', () => {
  assert.deepEqual(stored({ type: 'Heading', text: 'Hi' })?.props, { id: 'Heading-1', align: 'left', level: 'h1', text: 'Hi' })
  assert.deepEqual(stored({ type: 'Picture' })?.props,
    { id: 'Picture-1', align: 'center', alt: '', link: '', pictureId: null, width: 'full' })
  assert.deepEqual(stored({ type: 'Logo' })?.props, { id: 'Logo-1', align: 'left', size: 'md' })
  assert.deepEqual(stored({ type: 'Spacer' })?.props, { id: 'Spacer-1', height: 'md' })
  assert.deepEqual(stored({ type: 'Social', links: [{ network: 'x' }] })?.props,
    { id: 'Social-1', align: 'center', links: [{ network: 'x', url: '' }] })
  // An element's words default to none, its picture to none chosen, and its shape to the canvas's.
  assert.deepEqual(stored({ type: 'Hero', heading: 'Hi' })?.props, {
    id: 'Hero-1', align: 'center', alt: '', buttonLabel: '', buttonUrl: '', heading: 'Hi', height: 'md', pictureId: null,
    shade: 'dark', text: '',
  })
  assert.deepEqual(stored({ type: 'Rating' })?.props, { id: 'Rating-1', align: 'center', stars: 5, text: '' })
  assert.deepEqual(stored({ type: 'Products', items: [{ name: 'Beans' }] })?.props, { id: 'Products-1', perRow: 2, items: [{
    alt: '', buttonLabel: '', buttonUrl: '', name: 'Beans', pictureId: null, price: '', text: '', was: '',
  }] })
  assert.deepEqual(stored({ type: 'Table', rows: [{ label: 'Espresso', value: '2.50' }] })?.props,
    { id: 'Table-1', rows: [{ label: 'Espresso', value: '2.50' }] })
  // Containers: what they hold defaults to nothing, a Section to the canvas's band.
  assert.deepEqual(stored({ type: 'Section' })?.props, { id: 'Section-1', background: NEWSLETTER_DEFAULT_BAND, blocks: [] })
  assert.deepEqual(stored({ type: 'Card' })?.props, { id: 'Card-1', blocks: [] })
  assert.deepEqual(stored({ type: 'Columns', layout: 'quarters', middleRight: [{ type: 'Badge', text: 'New' }] })?.props, {
    id: 'Columns-1', layout: 'quarters', left: [], middle: [],
    middleRight: [{ type: 'Badge', props: { id: 'Badge-2', align: 'left', text: 'New' } }], right: [],
  })
  assert.deepEqual(stored({ type: 'Card', background: '#ffffff', blocks: [{ type: 'Text', text: '**Hi**', align: 'center' }] })?.props, {
    // What a Card holds is given its ids first.
    id: 'Card-2', background: '#ffffff', blocks: [{ type: 'Text', props: { id: 'Text-1', html: '<p style="text-align: center"><strong>Hi</strong></p>' } }],
  })
  // Every kind written with no more than it must have is a block the email may store.
  // Words and pictures default; a list of items, a share done and a heading's words are written.
  const least: Partial<Record<NewsletterBlockType, Record<string, unknown>>> = {
    Heading: { text: '' }, Text: { text: '' }, Button: { label: '' }, Social: { links: [{ network: 'website' }] },
    Menu: { links: [] }, Steps: { items: [] }, Table: { rows: [] }, Gallery: { pictures: [] }, Faq: { items: [] },
    Pricing: { plans: [] }, Products: { items: [] }, Progress: { value: 0 },
  }
  for (const type of NEWSLETTER_BLOCK_TYPES) {
    if (least[type] && type !== 'Heading' && type !== 'Text' && type !== 'Button' && type !== 'Progress') {
      assert.equal(NewsletterAuthoredBlockSchema.safeParse({ type }).success, false, `${type} names what it lists`)
    }
    const block = stored({ type, ...least[type] })
    const document = { content: [block], root: { props: NEWSLETTER_DEFAULT_STYLE } }
    assert.ok(NewsletterEmailDocumentSchema.safeParse(document).success, type)
  }
})

test('a setting named null is taken back, as if nobody had chosen it', () => {
  const cleared = (id: string, args: Record<string, unknown>) => {
    const result = made('email_update_block', { id, ...args })
    assert.deepEqual(result.operation, { op: 'update', id, props: args })
    return findNewsletterBlock(result.state.document, id)?.props as Record<string, unknown>
  }
  assert.equal('color' in cleared('title', { color: null }), false)
  const card = cleared('card', { background: null, border: null, padding: null })
  assert.deepEqual(Object.keys(card).sort(), ['blocks', 'id'])
  const four = cleared('four', { cellBackground: null, flip: null })
  assert.deepEqual([four['cellBackground'], four['flip'], four['layout']], [undefined, undefined, 'quarters'])
  const hero = cleared('hero', { position: null, strength: null, stockId: null })
  assert.deepEqual([hero['position'], hero['strength'], hero['stockId'], hero['shade']], [undefined, undefined, undefined, 'dark'])
  // The style's optional settings go back to their defaults the same way.
  const style = made('email_set_style', { buttonShape: null, cardColor: null, headingFontFamily: null })
  assert.deepEqual(style.state.document.root.props, NEWSLETTER_DEFAULT_STYLE)
  assert.equal(StyleArgsSchema.safeParse({ fontFamily: null }).success, false)
})

test('a setting every block of its kind has cannot be taken back, nor a kind\'s shape broken', () => {
  assert.match(refused('email_update_block', { id: 'title', level: null }), /^level: Expected .*A Heading block takes:/)
  assert.match(refused('email_update_block', { id: 'hero', shade: null }), /^shade: /)
  assert.match(refused('email_update_block', { id: 'four', layout: null }), /^layout: /)
  assert.match(refused('email_update_block', { id: 'card', blocks: [] }), /Unrecognized key\(s\) in object: 'blocks'\. A Card block takes: background, border, padding, radius\.$/)
  assert.match(refused('email_update_block', { id: 'hero', stockId: 'food/hero-99' }), /^stockId: Not one of the stock pictures\./)
  // What a written block holds is checked as it is parsed: a Card holds single blocks, and nothing holds a Section.
  const refusedBlock = (block: unknown) =>
    assert.equal(NewsletterAuthoredBlockSchema.safeParse(block).success, false, JSON.stringify(block))
  refusedBlock({ type: 'Card', blocks: [{ type: 'Card' }] })
  refusedBlock({ type: 'Card', blocks: [{ type: 'Columns' }] })
  refusedBlock({ type: 'Columns', left: [{ type: 'Columns' }] })
  refusedBlock({ type: 'Columns', middleRight: [{ type: 'Section' }] })
  refusedBlock({ type: 'Section', blocks: [{ type: 'Section' }] })
  refusedBlock({ type: 'Hero', colour: '#ffffff' })
  refusedBlock({ type: 'Products', perRow: 5 })
  refusedBlock({ type: 'Rating', stars: 6 })
  refusedBlock({ type: 'Gallery', pictures: Array.from({ length: 10 }, () => ({})) })
  refusedBlock({ type: 'Gallery', pictures: [{ alt: 'x', caption: 'not a setting' }] })
  refusedBlock({ type: 'Menu', links: [{ label: 'x', url: 'javascript:alert(1)' }] })
  refusedBlock({ type: 'Social', links: [] })
  refusedBlock({ type: 'Marquee' })
  assert.equal(refused('email_insert_block', { block: { type: 'Card' }, into: { block: 'card' } }),
    'A Section goes only in the email itself; a column holds single blocks and Cards; a Card holds single blocks only.')
  assert.equal(refused('email_insert_block', { block: { type: 'Hero', pictureId: '33333333-3333-4333-8333-333333333333' } }),
    '"33333333-3333-4333-8333-333333333333" is not one of the pictures listed. Use a listed id, or leave pictureId out.')
})

test('an element goes into a Card and into a fourth column, and the model is told where', () => {
  const inCard = made('email_insert_block', { block: { type: 'Stat', value: '12', label: 'cups' }, into: { block: 'card' } })
  assert.equal(inCard.note, 'Added as Stat-1 (Stat).')
  const card = findNewsletterBlock(inCard.state.document, 'card')
  assert.ok(card?.type === 'Card')
  assert.deepEqual(card.props.blocks.map((entry) => entry.type), ['Text', 'Stat'])
  const fourth = made('email_insert_block', { block: { type: 'Card', blocks: [{ type: 'Picture', pictureId: LISTED }] },
    into: { block: 'four', side: 'middleRight' } })
  assert.equal(fourth.note, 'Added as Card-2 (Card: Picture-1 (Picture)).')
  const four = findNewsletterBlock(fourth.state.document, 'four')
  assert.ok(four?.type === 'Columns')
  assert.deepEqual(four.props.middleRight.map((entry) => entry.type), ['Card'])
  assert.equal(refused('email_insert_block', { block: { type: 'Badge' }, into: { block: 'four' } }),
    'Name a side of Columns block "four": left, middle, middleRight, right.')
  // The model reads a Card with what it holds, and four columns by their four places.
  const view = newsletterDesignerView(fourth.state)
  assert.deepEqual(view.blocks[1], {
    id: 'card', type: 'Card', background: '#f3ead8', border: '#d6c7a7', padding: 'lg', blocks: [{ id: 'hours', type: 'Text', text: 'Open daily' }],
  })
  const sides = NEWSLETTER_COLUMN_SIDES as readonly string[]
  assert.deepEqual(Object.keys(view.blocks[2] ?? {}).filter((key) => sides.includes(key)),
    [...NEWSLETTER_COLUMN_SIDES])
})

type Property = { enum?: string[]; description?: string; items?: { properties?: Record<string, Property> } }
type Declared = { properties: Record<string, Property & { items?: Declared }> }
const parametersOf = (name: string) =>
  (NEWSLETTER_DESIGNER_TOOLS.find((tool) => tool.function.name === name)?.function.parameters as unknown as Declared)

test('the tools offer every kind and every setting the contract has, and nothing it has not', () => {
  const { block } = parametersOf('email_insert_block').properties as unknown as { block: Declared }
  const update = parametersOf('email_update_block').properties
  assert.deepEqual(block.properties['type']?.enum, [...NEWSLETTER_BLOCK_TYPES])
  for (const type of NEWSLETTER_BLOCK_TYPES) {
    for (const setting of Object.keys(NEWSLETTER_AUTHORED_SETTINGS[type])) {
      assert.ok(block.properties[setting], `${type}.${setting} is offered on a new block`)
      assert.ok(update[setting], `${type}.${setting} is offered to change`)
    }
  }
  const settings = new Set(NEWSLETTER_BLOCK_TYPES.flatMap((type) => Object.keys(NEWSLETTER_AUTHORED_SETTINGS[type])))
  assert.deepEqual(Object.keys(block.properties).filter((key) => !settings.has(key)).sort(),
    ['blocks', 'type', ...NEWSLETTER_COLUMN_SIDES].sort())
  assert.deepEqual(Object.keys(update).filter((key) => !settings.has(key)), ['id'])
  // One name is one setting, its choices every kind's that has it.
  assert.deepEqual(block.properties['shape']?.enum, [...NEWSLETTER_SECTION_SHAPES, ...NEWSLETTER_BADGE_SHAPES])
  for (const industry of NEWSLETTER_STOCK_INDUSTRIES) assert.ok(block.properties['stockId']?.description?.includes(industry))
  // What each place may hold: a column single blocks and Cards, a Card single blocks, a Section no Section.
  const inSection = block.properties['blocks']?.items as Declared
  const inColumn = block.properties['left']?.items as Declared
  const inCard = inColumn.properties['blocks']?.items as Declared
  const leaves = NEWSLETTER_BLOCK_TYPES.filter((type) => !['Section', 'Columns', 'Card'].includes(type))
  assert.deepEqual(inSection.properties['type']?.enum, [...leaves, 'Card', 'Columns'])
  assert.deepEqual(inColumn.properties['type']?.enum, [...leaves, 'Card'])
  assert.deepEqual(inCard.properties['type']?.enum, leaves)
  for (const side of NEWSLETTER_COLUMN_SIDES) assert.ok(inSection.properties[side], side)
  assert.ok(NEWSLETTER_ELEMENT_TYPES.every((type) => leaves.includes(type)))
})
