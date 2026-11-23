import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NEWSLETTER_DESIGNER_TOOL_NAMES,
  NewsletterDesignerChatRequestSchema,
  newsletterDesignerView,
  resolveNewsletterDesignerCall,
  runNewsletterDesignerCall,
  type NewsletterDesignerContext,
} from '../newsletter-designer.js'
import { NEWSLETTER_DESIGNER_BLOCK_REFERENCE, NEWSLETTER_DESIGNER_TOOLS } from '../newsletter-designer-tools.js'
import {
  NewsletterDesignerOperationSchema,
  applyNewsletterDesignerOperation,
  type NewsletterDesignerState,
} from '../newsletter-designer-operations.js'
import {
  NEWSLETTER_ALIGNS,
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_COLUMN_LAYOUTS,
  NEWSLETTER_DEFAULT_STYLE,
  NEWSLETTER_GALLERY_LAYOUTS,
  NEWSLETTER_SIDE_LAYOUTS,
  NEWSLETTER_SIZES,
  NewsletterEmailDocumentSchema,
  newsletterBlocks,
  type NewsletterBlockType,
  type NewsletterEmailDocument,
} from '../newsletter-email.js'
import { findNewsletterBlock } from '../newsletter-email-edit.js'

// The newsletter designer's tools (docs/standards/newsletter.md → "Agents"):
// each call resolved to a checked operation and made on the email, and every
// way a call is refused in words the model can correct itself by.

const LISTED = '11111111-1111-4111-8111-111111111111'
const MISPLACED = 'A Section goes only in the email itself; a column holds single blocks and Cards; '
  + 'a Card holds single blocks only.'
const IN_EMAIL = '22222222-2222-4222-8222-222222222222'
const STRANGER = '33333333-3333-4333-8333-333333333333'

const email = (): NewsletterEmailDocument => ({
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
  content: [
    { type: 'Heading', props: { id: 'title', align: 'left', level: 'h1', text: 'October news' } },
    { type: 'Text', props: { id: 'intro', html: '<p style="text-align: center">New <u>beans</u> are in.</p>' } },
    {
      type: 'Columns',
      props: {
        id: 'cols',
        layout: 'equal',
        left: [{ type: 'Picture', props: { id: 'pic', align: 'center', alt: 'Beans', link: '', pictureId: IN_EMAIL, width: 'full' } }],
        middle: [],
        middleRight: [],
        right: [{ type: 'Text', props: { id: 'side', html: '<p>From Ethiopia.</p>' } }],
      },
    },
    { type: 'Button', props: { id: 'cta', align: 'center', label: 'Shop', url: 'https://acme.example/shop' } },
  ],
})

const state = (): NewsletterDesignerState => ({ document: email(), subject: 'New beans', previewText: 'And a table for two' })

const context = (): NewsletterDesignerContext => {
  let made = 0
  return { pictureIds: new Set([LISTED]), newId: (type: NewsletterBlockType) => `${type}-new-${made += 1}` }
}

const run = (name: string, args: unknown, from: NewsletterDesignerState = state()) =>
  runNewsletterDesignerCall(name, args, from, context())

const made = (name: string, args: unknown, from: NewsletterDesignerState = state()) => {
  const result = run(name, args, from)
  if (!result.ok) return assert.fail(`refused: ${result.reason}`)
  // What the browser is sent parses as an operation, and the email it makes is a valid one.
  const overTheWire: unknown = JSON.parse(JSON.stringify(result.operation))
  assert.deepEqual(NewsletterDesignerOperationSchema.parse(overTheWire), result.operation)
  assert.ok(NewsletterEmailDocumentSchema.safeParse(result.state.document).success)
  return result
}

const refused = (name: string, args: unknown, from: NewsletterDesignerState = state()): string => {
  const result = run(name, args, from)
  return result.ok ? assert.fail(`not refused: ${JSON.stringify(result.operation)}`) : result.reason
}

const order = (document: NewsletterEmailDocument) => document.content.map((entry) => entry.props.id)

test('the tools are the seven of the vocabulary, with the contract\'s own lists', () => {
  assert.deepEqual(NEWSLETTER_DESIGNER_TOOLS.map((tool) => tool.function.name), NEWSLETTER_DESIGNER_TOOL_NAMES)
  assert.deepEqual(NEWSLETTER_DESIGNER_TOOL_NAMES, [
    'email_set', 'email_insert_block', 'email_update_block', 'email_move_block', 'email_remove_block',
    'email_set_style', 'email_set_subject',
  ])
  const insert = NEWSLETTER_DESIGNER_TOOLS.find((tool) => tool.function.name === 'email_insert_block')
  type Declared = { block: { properties: Record<string, { enum?: string[] }> } }
  const { block } = insert?.function.parameters.properties as Declared
  assert.deepEqual(block.properties['type']?.enum, [...NEWSLETTER_BLOCK_TYPES])
  // A setting's choices are written in the block reference, for each kind that has it, with the contract's own lists.
  const lineOf = (type: string) => NEWSLETTER_DESIGNER_BLOCK_REFERENCE.split('\n')
    .find((line) => line.startsWith(`- ${type}: `)) ?? ''
  assert.ok(lineOf('Heading').includes(`align (${NEWSLETTER_ALIGNS.join('|')})`))
  assert.ok(lineOf('Logo').includes(`size (${NEWSLETTER_SIZES.join('|')})`))
  assert.ok(lineOf('Columns').includes(`layout (${NEWSLETTER_COLUMN_LAYOUTS.join('|')})`))
  assert.ok(lineOf('Person').includes(`layout (${NEWSLETTER_SIDE_LAYOUTS.join('|')})`))
  assert.ok(lineOf('Gallery').includes(`layout (${NEWSLETTER_GALLERY_LAYOUTS.join('|')})`))
  assert.equal(run('email_delete_everything', {}).ok, false)
  assert.match(refused('email_delete_everything', {}), /There is no tool "email_delete_everything"\. The tools are: email_set, /)
})

test('the designer reads the email with its ids, a Text block\'s words as markup', () => {
  assert.deepEqual(newsletterDesignerView(state()), {
    subject: 'New beans',
    previewText: 'And a table for two',
    style: NEWSLETTER_DEFAULT_STYLE,
    blocks: [
      { id: 'title', type: 'Heading', align: 'left', level: 'h1', text: 'October news' },
      { id: 'intro', type: 'Text', text: 'New __beans__ are in.', align: 'center' },
      {
        id: 'cols', type: 'Columns', layout: 'equal',
        left: [{ id: 'pic', type: 'Picture', align: 'center', alt: 'Beans', link: '', pictureId: IN_EMAIL, width: 'full' }],
        right: [{ id: 'side', type: 'Text', text: 'From Ethiopia.' }],
      },
      { id: 'cta', type: 'Button', align: 'center', label: 'Shop', url: 'https://acme.example/shop' },
    ],
  })
})

test('email_insert_block: last by default, beside a block, or into one side of the columns', () => {
  const last = made('email_insert_block', { block: { type: 'Heading', text: 'Thanks', level: 'h2' } })
  assert.deepEqual(order(last.state.document), ['title', 'intro', 'cols', 'cta', 'Heading-new-1'])
  assert.deepEqual(findNewsletterBlock(last.state.document, 'Heading-new-1'), {
    type: 'Heading', props: { id: 'Heading-new-1', align: 'left', level: 'h2', text: 'Thanks' },
  })
  // The model is told the id it will need to change the block next.
  assert.equal(last.note, 'Added as Heading-new-1 (Heading).')

  const before = made('email_insert_block', { block: { type: 'Divider' }, before: 'cta' })
  assert.deepEqual(order(before.state.document), ['title', 'intro', 'cols', 'Divider-new-1', 'cta'])
  const after = made('email_insert_block', { block: { type: 'Spacer', height: 'lg' }, after: 'title' })
  assert.deepEqual(order(after.state.document), ['title', 'Spacer-new-1', 'intro', 'cols', 'cta'])

  // Text arrives as markup and is stored as rich text; a button keeps its defaults.
  const inside = made('email_insert_block', {
    block: { type: 'Text', text: 'Roasted **this week**.\n\n- Washed\n- Natural' }, after: 'side',
  })
  const columns = findNewsletterBlock(inside.state.document, 'cols')
  assert.ok(columns?.type === 'Columns')
  assert.deepEqual(columns.props.right.map((child) => child.props.id), ['side', 'Text-new-1'])
  assert.deepEqual(columns.props.right[1]?.props, {
    id: 'Text-new-1', html: '<p>Roasted <strong>this week</strong>.</p><ul><li>Washed</li><li>Natural</li></ul>',
  })
  const into = made('email_insert_block', { block: { type: 'Button', label: 'Menu' }, into: { block: 'cols', side: 'left' } })
  const filled = findNewsletterBlock(into.state.document, 'cols')
  assert.ok(filled?.type === 'Columns')
  assert.deepEqual(filled.props.left[1], { type: 'Button', props: { id: 'Button-new-1', align: 'center', label: 'Menu', url: '' } })

  // A whole Columns block with what it holds, each with an id the model is told.
  const nested = made('email_insert_block', {
    block: { type: 'Columns', layout: 'wideLeft', left: [{ type: 'Text', text: 'Left' }], right: [{ type: 'Logo' }] },
  })
  assert.equal(nested.note, 'Added as Columns-new-1 (Columns: left Text-new-2 (Text); right Logo-new-3 (Logo)).')
})

test('email_insert_block refuses what the email cannot hold, saying what it can', () => {
  assert.equal(
    refused('email_insert_block', { block: { type: 'Divider' }, after: 'nope' }),
    'There is no block "nope". The blocks are: title, intro, cols, pic, side, cta.',
  )
  assert.equal(
    refused('email_insert_block', { block: { type: 'Columns' }, into: { block: 'cols', side: 'left' } }),
    MISPLACED,
  )
  assert.equal(
    refused('email_insert_block', { block: { type: 'Columns' }, after: 'side' }),
    MISPLACED,
  )
  assert.equal(
    refused('email_insert_block', { block: { type: 'Divider' }, into: { block: 'title', side: 'left' } }),
    'Block "title" is a Heading; only a Section, a Card or a Columns block holds blocks.',
  )
  assert.equal(refused('email_insert_block', { block: { type: 'Divider' }, before: 'cta', after: 'title' }), 'Name one place: before, after or into.')
  // A model cannot write a Columns block inside one, or a kind that does not exist.
  assert.match(refused('email_insert_block', { block: { type: 'Columns', left: [{ type: 'Columns' }] } }), /block/)
  assert.match(refused('email_insert_block', { block: { type: 'Marquee', url: 'https://x.example' } }), /block/)
  assert.match(refused('email_insert_block', { block: { type: 'Button', label: 'Go', url: 'javascript:alert(1)' } }), /A link starts with https/)
  // A picture is one the team listed, never an id the model made up.
  assert.equal(
    refused('email_insert_block', { block: { type: 'Picture', pictureId: STRANGER } }),
    `"${STRANGER}" is not one of the pictures listed. Use a listed id, or leave pictureId out.`,
  )
  assert.ok(run('email_insert_block', { block: { type: 'Picture', pictureId: LISTED, alt: 'A cup' } }).ok)
  assert.ok(run('email_insert_block', { block: { type: 'Picture', pictureId: IN_EMAIL } }).ok, 'a picture already in the email')
  assert.ok(run('email_insert_block', { block: { type: 'Picture' } }).ok, 'a placeholder the person fills')
})

test('email_update_block changes the settings named and nothing else', () => {
  const heading = made('email_update_block', { id: 'title', text: 'Říjnové novinky', align: 'center' })
  assert.deepEqual(findNewsletterBlock(heading.state.document, 'title')?.props, {
    id: 'title', align: 'center', level: 'h1', text: 'Říjnové novinky',
  })
  // New words keep the place the paragraphs sat in.
  const words = made('email_update_block', { id: 'intro', text: 'Fresh **beans**.' })
  assert.deepEqual(findNewsletterBlock(words.state.document, 'intro')?.props, {
    id: 'intro', html: '<p style="text-align: center">Fresh <strong>beans</strong>.</p>',
  })
  // A new place alone keeps the words as they were written, underline and all.
  const place = made('email_update_block', { id: 'intro', align: 'right' })
  assert.deepEqual(findNewsletterBlock(place.state.document, 'intro')?.props, {
    id: 'intro', html: '<p style="text-align: right">New <u>beans</u> are in.</p>',
  })
  const left = made('email_update_block', { id: 'intro', align: 'left' })
  assert.deepEqual(findNewsletterBlock(left.state.document, 'intro')?.props, { id: 'intro', html: '<p>New <u>beans</u> are in.</p>' })
  const inColumn = made('email_update_block', { id: 'pic', pictureId: LISTED, link: 'https://acme.example/beans' })
  assert.deepEqual(findNewsletterBlock(inColumn.state.document, 'pic')?.props, {
    id: 'pic', align: 'center', alt: 'Beans', link: 'https://acme.example/beans', pictureId: LISTED, width: 'full',
  })
  const layout = made('email_update_block', { id: 'cols', layout: 'wideRight' })
  const columns = findNewsletterBlock(layout.state.document, 'cols')
  assert.ok(columns?.type === 'Columns')
  assert.deepEqual([columns.props.layout, columns.props.left.length, columns.props.right.length], ['wideRight', 1, 1])
})

test('email_update_block refuses a setting the block does not have, and a block that is not there', () => {
  assert.match(
    refused('email_update_block', { id: 'title', url: 'https://acme.example' }),
    /A Heading block takes: text, level, align, color\.$/,
  )
  assert.match(refused('email_update_block', { id: 'cols', left: [] }), /A Columns block takes: layout, valign, phone, flip, cellBackground, cellBorder\.$/)
  assert.equal(refused('email_update_block', { id: 'cta' }), 'Name at least one setting to change.')
  assert.match(refused('email_update_block', { id: 'cta', url: 'shop.example' }), /url: A link starts with https/)
  assert.match(refused('email_update_block', { id: 'pic', pictureId: STRANGER }), /is not one of the pictures listed/)
  assert.equal(
    refused('email_update_block', { id: 'Heading-1', text: 'Hi' }),
    'There is no block "Heading-1". The blocks are: title, intro, cols, pic, side, cta.',
  )
  assert.match(refused('email_update_block', { text: 'no id' }), /id: Required/)
})

test('email_move_block and email_remove_block', () => {
  assert.deepEqual(order(made('email_move_block', { id: 'cta', before: 'intro' }).state.document), ['title', 'cta', 'intro', 'cols'])
  assert.deepEqual(order(made('email_move_block', { id: 'title' }).state.document), ['intro', 'cols', 'cta', 'title'])
  assert.deepEqual(order(made('email_move_block', { id: 'title', after: 'cols' }).state.document), ['intro', 'cols', 'title', 'cta'])
  const into = made('email_move_block', { id: 'cta', into: { block: 'cols', side: 'left' } })
  const columns = findNewsletterBlock(into.state.document, 'cols')
  assert.ok(columns?.type === 'Columns')
  assert.deepEqual([order(into.state.document), columns.props.left.map((child) => child.props.id)], [['title', 'intro', 'cols'], ['pic', 'cta']])
  // Out of a column and into the email.
  assert.deepEqual(order(made('email_move_block', { id: 'side', before: 'title' }).state.document), ['side', 'title', 'intro', 'cols', 'cta'])
  assert.equal(refused('email_move_block', { id: 'cols', into: { block: 'cols', side: 'left' } }), MISPLACED)
  assert.equal(refused('email_move_block', { id: 'cols', after: 'pic' }), MISPLACED)
  const twoColumns = made('email_insert_block', { block: { type: 'Columns' } }).state
  assert.equal(
    refused('email_move_block', { id: 'cols', into: { block: 'Columns-new-1', side: 'right' } }, twoColumns),
    MISPLACED,
  )
  assert.match(refused('email_move_block', { id: 'gone', before: 'title' }), /^There is no block "gone"\./)
  assert.match(refused('email_move_block', { id: 'title', before: 'gone' }), /^There is no block "gone"\./)

  assert.deepEqual(order(made('email_remove_block', { id: 'intro' }).state.document), ['title', 'cols', 'cta'])
  // A Columns block goes with what it holds.
  const without = made('email_remove_block', { id: 'cols' })
  assert.deepEqual(newsletterBlocks(without.state.document).map((entry) => entry.props.id), ['title', 'intro', 'cta'])
  assert.match(refused('email_remove_block', { id: 'gone' }), /^There is no block "gone"\./)
})

test('email_set_style takes a real family and real colours', () => {
  const style = made('email_set_style', { fontFamily: 'playfair display', accentColor: '#16a34a' })
  assert.deepEqual(style.state.document.root.props, {
    ...NEWSLETTER_DEFAULT_STYLE, accentColor: '#16a34a', fontFamily: 'Playfair Display',
  })
  assert.deepEqual(style.operation, { op: 'style', style: { accentColor: '#16a34a', fontFamily: 'Playfair Display' } })
  assert.equal(refused('email_set_style', { fontFamily: 'Comic Sans From Space' }), '"Comic Sans From Space" is not a Google Fonts family.')
  assert.match(refused('email_set_style', { accentColor: 'green' }), /accentColor: A colour is six hex digits after a #\./)
  assert.equal(refused('email_set_style', {}), 'Name the font, a colour or the button shape to change.')
  assert.match(refused('email_set_style', { fontSize: 20 }), /Unrecognized key/)
})

test('email_set_subject changes the two lines read before the email is opened', () => {
  const subject = made('email_set_subject', { subject: '  Čerstvě upraženo  ' })
  assert.deepEqual([subject.state.subject, subject.state.previewText], ['Čerstvě upraženo', 'And a table for two'])
  const preview = made('email_set_subject', { previewText: 'Three new coffees' })
  assert.deepEqual([preview.state.subject, preview.state.previewText], ['New beans', 'Three new coffees'])
  assert.equal(preview.state.document, preview.state.document)
  assert.equal(refused('email_set_subject', {}), 'Name the subject or the preview text.')
  assert.match(refused('email_set_subject', { subject: 'x'.repeat(201) }), /subject: String must contain at most 200/)
})

test('email_set writes the whole email, and keeps the style it does not name', () => {
  const written = made('email_set', {
    style: { accentColor: '#b45309' },
    blocks: [
      { type: 'Logo' },
      { type: 'Heading', text: 'Autumn at Acme' },
      { type: 'Text', text: 'Dear friends,\n\nthe **new roast** is here.' },
      { type: 'Picture', pictureId: LISTED, alt: 'The roastery' },
      { type: 'Columns', left: [{ type: 'Text', text: 'Left' }], right: [{ type: 'Button', label: 'Order', url: 'https://acme.example/order' }] },
    ],
  })
  assert.deepEqual(order(written.state.document), ['Logo-new-1', 'Heading-new-2', 'Text-new-3', 'Picture-new-4', 'Columns-new-5'])
  assert.deepEqual(written.state.document.root.props, { ...NEWSLETTER_DEFAULT_STYLE, accentColor: '#b45309' })
  assert.deepEqual(findNewsletterBlock(written.state.document, 'Text-new-3')?.props, {
    id: 'Text-new-3', html: '<p>Dear friends,</p><p>the <strong>new roast</strong> is here.</p>',
  })
  assert.equal(
    written.note,
    'The email is replaced. Its blocks: Logo-new-1 (Logo), Heading-new-2 (Heading), Text-new-3 (Text), '
    + 'Picture-new-4 (Picture), Columns-new-5 (Columns: left Text-new-6 (Text); right Button-new-7 (Button)).',
  )
  assert.equal(made('email_set', { blocks: [] }).state.document.content.length, 0)
  assert.match(refused('email_set', { blocks: [{ type: 'Picture', pictureId: STRANGER }] }), /is not one of the pictures listed/)
  // An email past its limits is refused whole, never trimmed.
  assert.equal(
    refused('email_set', { blocks: Array.from({ length: 201 }, () => ({ type: 'Divider' })) }),
    'An email holds at most 200 blocks.',
  )
  assert.match(refused('email_set', {}), /blocks: Required/)
})

test('a call is refused the same whatever words surround it: its arguments decide', () => {
  // The designer acts on arguments, never on the request's wording or language.
  for (const args of ['make it warmer', null, 7, [], { block: 'a heading please' }]) {
    assert.equal(resolveNewsletterDesignerCall('email_insert_block', args, state(), context()).ok, false)
  }
})

test('the canvas refuses an operation its email can no longer take, and says why', () => {
  // The server checked the change against the email it was sent; the person removed the block since.
  const sent = made('email_update_block', { id: 'cta', label: 'Order now' })
  const canvas: NewsletterDesignerState = {
    ...state(), document: { ...email(), content: email().content.filter((entry) => entry.props.id !== 'cta') },
  }
  assert.deepEqual(applyNewsletterDesignerOperation(canvas, sent.operation), {
    ok: false, reason: 'There is no block "cta". The blocks are: title, intro, cols, pic, side.',
  })
  // And makes what it still can, on its own email: an edit of the person's stays.
  const edited: NewsletterDesignerState = {
    ...state(),
    document: { ...email(), content: [...email().content, { type: 'Divider', props: { id: 'mine' } }] },
  }
  const applied = applyNewsletterDesignerOperation(edited, sent.operation)
  assert.ok(applied.ok)
  assert.deepEqual(order(applied.state.document), ['title', 'intro', 'cols', 'cta', 'mine'])
  assert.deepEqual(findNewsletterBlock(applied.state.document, 'cta')?.props, {
    id: 'cta', align: 'center', label: 'Order now', url: 'https://acme.example/shop',
  })
})

test('a request carries the conversation, the email and what the canvas could not take', () => {
  const parsed = NewsletterDesignerChatRequestSchema.parse({
    messages: [{ role: 'user', content: 'udělej to vřelejší a přidej tlačítko na menu' }],
    document: email(),
    subject: 'New beans',
    previewText: '',
  })
  assert.deepEqual([parsed.pictures, parsed.notApplied], [[], []])
  assert.ok(!NewsletterDesignerChatRequestSchema.safeParse({ ...parsed, document: { content: [] } }).success)
  assert.ok(!NewsletterDesignerChatRequestSchema.safeParse({ ...parsed, pictures: [{ id: 'not-a-uuid', name: 'x' }] }).success)
  assert.ok(!NewsletterDesignerChatRequestSchema.safeParse({ ...parsed, campaignId: LISTED }).success)
})

test('a change that makes words hard to read says so to the model that made it, and only then', () => {
  // Pale yellow words on the email's white card.
  const first = made('email_update_block', { id: 'title', color: '#fde68a' })
  assert.match(first.note, /Hard to read now[\s\S]*- title: its heading is #fde68a on #[0-9a-f]{6}, /)
  assert.match(first.note, /, \d\.\d:1 where 3:1 is needed/)
  // The next change does not bring it up again: the email already had it.
  const next = made('email_update_block', { id: 'cta', label: 'Shop now' }, first.state)
  assert.doesNotMatch(next.note, /Hard to read/)
  // A change that reads well says nothing of it.
  assert.doesNotMatch(made('email_update_block', { id: 'title', color: '#111827' }).note, /Hard to read/)
})

test('a block is accepted with only the settings the reference marks as needed, and told which one it lacks', () => {
  const sample: Record<string, unknown> = {
    text: 'Words', label: 'Go', links: [], items: [], rows: [], pictures: [], value: 50, plans: [],
  }
  const lines = NEWSLETTER_DESIGNER_BLOCK_REFERENCE.split('\n')
  assert.match(lines[0] ?? '', /A setting marked \* must be given/)
  const needy: string[] = []
  for (const type of NEWSLETTER_BLOCK_TYPES) {
    const line = lines.find((entry) => entry.startsWith(`- ${type}: `)) ?? assert.fail(`${type} is not listed`)
    const needed = [...line.matchAll(/(?:: |, )([A-Za-z]+)\*/g)].map((match) => match[1] ?? '')
    if (needed.length === 0) {
      assert.ok(run('email_insert_block', { block: { type } }).ok, `a bare ${type} is accepted`)
      continue
    }
    needy.push(type)
    // What is missing is named, not "Invalid input".
    assert.match(refused('email_insert_block', { block: { type } }), new RegExp(`block\\.${needed[0]}: Required`))
    const given = Object.fromEntries(needed.map((key) => [key, sample[key]]))
    // Social icons are nothing without one page to lead to.
    if (type === 'Social') given['links'] = [{ network: 'facebook', url: '' }]
    made('email_insert_block', { block: { type, ...given } })
  }
  assert.deepEqual(needy, [
    'Heading', 'Text', 'Button', 'Social', 'Menu', 'Steps', 'Table', 'Gallery', 'Progress', 'Faq', 'Pricing', 'Products',
  ])
})

test('a picture of the team\'s is taken away or changed for a stock one by naming pictureId null', () => {
  const toStock = made('email_update_block', { id: 'pic', pictureId: null, stockId: 'food/hero-1' })
  const picture = findNewsletterBlock(toStock.state.document, 'pic')
  assert.deepEqual(picture?.type === 'Picture' && [picture.props.pictureId, picture.props.stockId], [null, 'food/hero-1'])
  // An optional setting named null is left out again; the picture stays a place to fill.
  const emptied = made('email_update_block', { id: 'pic', stockId: null }, toStock.state)
  const left = findNewsletterBlock(emptied.state.document, 'pic')
  assert.ok(left?.type === 'Picture' && left.props.pictureId === null && !('stockId' in left.props))
})

test('what the designer reads it can write back: an emptied Social block, and every way words are set', () => {
  // A person may take every page off a Social block; the email is still writable.
  const withSocial = made('email_insert_block', { block: { type: 'Social', links: [] } })
  // What is read carries ids at every depth; what is written carries none.
  const unnamed = (value: unknown): unknown => (Array.isArray(value) ? value.map(unnamed)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'id').map(([key, inner]) => [key, unnamed(inner)]))
      : value)
  made('email_set', { blocks: unnamed(newsletterDesignerView(withSocial.state).blocks) }, withSocial.state)
  // Underline and struck words have marks of their own, so an agent's rewrite keeps them.
  const set = made('email_update_block', { id: 'intro', text: '**Bold**, *slanted*, __underlined__ and ~~struck~~.' })
  const intro = findNewsletterBlock(set.state.document, 'intro')
  assert.ok(intro?.type === 'Text')
  assert.match(intro.props.html, /<strong>Bold<\/strong>, <em>slanted<\/em>, <u>underlined<\/u> and <s>struck<\/s>\./)
  const read = newsletterDesignerView(set.state).blocks.find((block) => block.id === 'intro') as { text?: string }
  assert.equal(read.text, '**Bold**, *slanted*, __underlined__ and ~~struck~~.')
  // An identifier with underscores is words, not markup.
  const plain = made('email_update_block', { id: 'intro', text: 'Set snake_case__name__x first.' })
  const kept = findNewsletterBlock(plain.state.document, 'intro')
  assert.ok(kept?.type === 'Text' && !kept.props.html.includes('<u>'))
})

test('the style takes null for what goes back to its default, and the reference states ranges and phone choices', () => {
  made('email_set_style', { headingFontFamily: null, cardColor: null, buttonShape: null })
  const style = NEWSLETTER_DESIGNER_TOOLS.find((tool) => tool.function.name === 'email_set_style')
    ?.function.parameters.properties as Record<string, { type?: unknown }>
  for (const key of ['headingFontFamily', 'cardColor', 'buttonShape']) assert.deepEqual(style[key]?.type, ['string', 'null'])
  assert.match(NEWSLETTER_DESIGNER_BLOCK_REFERENCE, /perRow \(2–4\)/)
  assert.match(NEWSLETTER_DESIGNER_BLOCK_REFERENCE, /stars \(1–5\)/)
  assert.match(NEWSLETTER_DESIGNER_BLOCK_REFERENCE, /value\* \(0–100\)/)
  assert.match(NEWSLETTER_DESIGNER_BLOCK_REFERENCE, /Products: stack or pair\./)
  assert.equal(refused('email_insert_block', { block: { type: 'Products', items: [], phone: 'keep' } }).includes('phone'), true)
})

test('a call that writes blocks forgives a slip: a list sent as JSON text is read, a setting that is not there is left out and named', () => {
  // A long list arrives as its JSON text from some models; refusing it costs the whole email written again.
  const blocks = [{ type: 'Heading', text: 'Autumn at Acme' }, { type: 'Text', text: 'The new roast is here.' }]
  const set = made('email_set', { blocks: JSON.stringify(blocks), style: JSON.stringify({ accentColor: '#b45309' }), subject: 'Autumn' })
  assert.deepEqual(order(set.state.document), ['Heading-new-1', 'Text-new-2'])
  assert.equal(set.state.document.root.props.accentColor, '#b45309')
  // The subject is another call's: the email is still written, and the answer says where the subject goes.
  assert.equal(set.state.subject, 'New beans')
  assert.equal(
    set.note,
    'The email is replaced. Its blocks: Heading-new-1 (Heading), Text-new-2 (Text).\n'
    + 'Left out, because they are not settings there: subject at the call itself. '
    + 'The subject and preview text are set with email_set_subject.',
  )
  // A setting of another kind, however deep, is dropped and named; the block is added without it.
  const added = made('email_insert_block', {
    block: JSON.stringify({
      type: 'Section', background: '#3b2a1a',
      blocks: [{ type: 'Heading', text: 'Hi', url: 'https://x.example' }, { type: 'Products', items: [{ name: 'Beans', sku: 'B-1' }] }],
    }),
  })
  assert.ok(added.note.endsWith(
    '\nLeft out, because they are not settings there: url at block.blocks.0; sku at block.blocks.1.items.0.',
  ), added.note)
  assert.deepEqual(findNewsletterBlock(added.state.document, 'Heading-new-2')?.props, {
    align: 'left', id: 'Heading-new-2', level: 'h1', text: 'Hi',
  })
  // What is wrong beyond that is still refused, and names the stray setting with it.
  assert.equal(
    refused('email_insert_block', { block: { type: 'Heading', level: 'h2', url: 'https://x.example' } }),
    "block.text: Required; block: Unrecognized key(s) in object: 'url'",
  )
  assert.equal(
    refused('email_insert_block', { block: { type: 'Section', blocks: [{ level: 'h2', text: 'From the blog' }] } }),
    'block.blocks.0: not a block that goes here: its type is missing, unknown, or one this place does not hold',
  )
  // JSON text that does not parse is refused in words that say so; a change to one block is as strict as before.
  assert.equal(
    refused('email_set', { blocks: '[{"type": "Heading", "text": "Hi"}}]' }),
    'blocks: sent as text that is not valid JSON; send the list or object itself. '
    + `It breaks after ${JSON.stringify('[{"type": "Heading", "text": "Hi"}')}.`,
  )
  assert.equal(refused('email_insert_block', { block: 'a heading please' }), 'block: Expected object, received string')
  assert.match(refused('email_update_block', { id: 'title', url: 'https://x.example' }), /A Heading block takes: text, level, align, color\.$/)
})
