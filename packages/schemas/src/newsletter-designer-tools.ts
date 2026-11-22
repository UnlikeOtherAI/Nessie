import {
  NEWSLETTER_ALIGNS,
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_BUTTON_LOOKS,
  NEWSLETTER_BUTTON_SHAPES,
  NEWSLETTER_BUTTON_WIDTHS,
  NEWSLETTER_COLUMN_LAYOUTS,
  NEWSLETTER_COLUMN_SIDES,
  NEWSLETTER_DIVIDER_WIDTHS,
  NEWSLETTER_HEADING_LEVELS,
  NEWSLETTER_PADDINGS,
  NEWSLETTER_PHONE_COLUMNS,
  NEWSLETTER_PICTURE_CORNERS,
  NEWSLETTER_PICTURE_WIDTHS,
  NEWSLETTER_SECTION_SHAPES,
  NEWSLETTER_SIZES,
  NEWSLETTER_SOCIAL_NETWORKS,
  NEWSLETTER_SOCIAL_SHAPES,
  NEWSLETTER_SOCIAL_TONES,
  NEWSLETTER_VALIGNS,
  type NewsletterBlockType,
} from './newsletter-email.js'
import { NEWSLETTER_DESIGNER_LINK_RULE as LINK_RULE, type NewsletterDesignerToolName } from './newsletter-designer.js'
import { NEWSLETTER_STOCK_INDUSTRIES, NEWSLETTER_STOCK_SLOT_IDS } from './newsletter-stock.js'

/**
 * The newsletter designer's seven tools as an OpenAI-compatible request
 * declares them: what the model is offered. Their enums are the contract's
 * own lists, and what a call's arguments must be is `newsletter-designer.ts`.
 */

const MARKUP = 'Markup: a blank line between paragraphs; "- " starts a list item, "1. " a numbered one, "> " a '
  + 'quotation; **bold**, *italic*, [the words](https://address).'

const COLOUR = 'as #rrggbb. Left out, the colour that reads where the block sits'

const SETTINGS = {
  text: { type: 'string', description: `Heading: plain words. Text: ${MARKUP}` },
  level: {
    type: 'string', enum: [...NEWSLETTER_HEADING_LEVELS],
    description: 'Heading: display is an extra-large title, h1 the email\'s title, h2 a section, h3 a small heading.',
  },
  align: { type: 'string', enum: [...NEWSLETTER_ALIGNS] },
  color: { type: 'string', description: `Heading, Text, Button, Divider: its own colour, ${COLOUR}; a Button's is the accent.` },
  size: { type: 'string', enum: [...NEWSLETTER_SIZES], description: 'Logo, Text, Button, Social: sm, md or lg.' },
  label: { type: 'string', description: 'Button: its words.' },
  url: { type: 'string', description: `Button: where it leads. ${LINK_RULE}` },
  look: { type: 'string', enum: [...NEWSLETTER_BUTTON_LOOKS], description: 'Button: filled, or an outline only.' },
  pictureId: {
    type: 'string',
    description: 'Picture: an id from the pictures listed. Left out with no stockId, the block is a placeholder the person fills.',
  },
  stockId: {
    type: 'string',
    description: `Picture: one of Nessie's stock pictures, as industry/place. Industries: ${NEWSLETTER_STOCK_INDUSTRIES.join(', ')}. `
      + `Places: ${NEWSLETTER_STOCK_SLOT_IDS.join(', ')} (hero and wide are landscape scenes, story a smaller scene, `
      + 'item a square close-up, tall upright, person a portrait).',
  },
  alt: { type: 'string', description: 'Picture: what it shows, for a reader who cannot see it.' },
  link: { type: 'string', description: `Picture: where a press on it leads. ${LINK_RULE}` },
  width: {
    type: 'string',
    enum: [...new Set([...NEWSLETTER_PICTURE_WIDTHS, ...NEWSLETTER_BUTTON_WIDTHS, ...NEWSLETTER_DIVIDER_WIDTHS])],
    description: `Picture: ${NEWSLETTER_PICTURE_WIDTHS.join(', ')} of the room. Button: ${NEWSLETTER_BUTTON_WIDTHS.join(' or ')}. `
      + `Divider: ${NEWSLETTER_DIVIDER_WIDTHS.join(', ')}.`,
  },
  corners: { type: 'string', enum: [...NEWSLETTER_PICTURE_CORNERS], description: 'Picture: circle suits a square portrait.' },
  links: {
    type: 'array',
    description: 'Social: the icons, in order, each a network and the address it leads to.',
    items: {
      type: 'object',
      properties: { network: { type: 'string', enum: [...NEWSLETTER_SOCIAL_NETWORKS] }, url: { type: 'string' } },
      required: ['network'],
    },
  },
  tone: { type: 'string', enum: [...NEWSLETTER_SOCIAL_TONES], description: 'Social: auto reads on any background.' },
  iconShape: { type: 'string', enum: [...NEWSLETTER_SOCIAL_SHAPES], description: 'Social: plain marks, or each in a disc.' },
  thickness: { type: 'string', enum: [...NEWSLETTER_SIZES], description: 'Divider.' },
  height: { type: 'string', enum: [...NEWSLETTER_SIZES], description: 'Spacer.' },
  layout: {
    type: 'string', enum: [...NEWSLETTER_COLUMN_LAYOUTS],
    description: 'Columns: thirds is three columns (left, middle, right), quarters four (left, middle, middleRight, right), '
      + 'the rest two; narrowLeft and narrowRight are a quarter beside three quarters.',
  },
  valign: { type: 'string', enum: [...NEWSLETTER_VALIGNS], description: 'Columns: how the columns line up.' },
  phone: {
    type: 'string', enum: [...NEWSLETTER_PHONE_COLUMNS],
    description: 'Columns: on a phone, stack one under another (the default) or keep side by side.',
  },
  cellBackground: { type: 'string', description: 'Columns: draws each column as a card of this colour, as #rrggbb.' },
  cellBorder: { type: 'string', description: 'Columns: an outline around each column, as #rrggbb.' },
  background: { type: 'string', description: 'Section: its colour, as #rrggbb. Text on it stays readable.' },
  shape: {
    type: 'string', enum: [...NEWSLETTER_SECTION_SHAPES],
    description: 'Section: a band from edge to edge (the default), or a box with corners inside the email\'s margins.',
  },
  padding: {
    type: 'string', enum: [...NEWSLETTER_PADDINGS],
    description: 'Section: the space around what it holds; with none a full-width Picture meets the email\'s edges.',
  },
  border: { type: 'string', description: 'Section: an outline, as #rrggbb; it shows on a box.' },
} as const

const HOLDER_SETTINGS = ['layout', 'valign', 'phone', 'cellBackground', 'cellBorder', 'background', 'shape', 'padding', 'border']
const SECTION_SETTINGS = ['background', 'shape', 'padding', 'border']
const HOLDERS = new Set<NewsletterBlockType>(['Columns', 'Section'])
const LEAF_TYPES = NEWSLETTER_BLOCK_TYPES.filter((type) => !HOLDERS.has(type))
const LEAF_SETTINGS = Object.fromEntries(Object.entries(SETTINGS).filter(([key]) => !HOLDER_SETTINGS.includes(key)))
const LEAF = {
  type: 'object',
  properties: { type: { type: 'string', enum: LEAF_TYPES }, ...LEAF_SETTINGS },
  required: ['type'],
}
const COLUMNS = Object.fromEntries(NEWSLETTER_COLUMN_SIDES.map((side) => [side, { type: 'array', items: LEAF }]))
const IN_SECTION = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: [...LEAF_TYPES, 'Columns'] },
    ...Object.fromEntries(Object.entries(SETTINGS).filter(([key]) => !SECTION_SETTINGS.includes(key))),
    ...COLUMNS,
  },
  required: ['type'],
}
const BLOCK = {
  type: 'object',
  description: 'A block: its type and that type\'s settings. Logo is the team\'s own logo. Social is a row of icons '
    + 'leading to the team\'s pages. A Columns block holds single blocks in its columns. A Section is a band of colour '
    + 'across the email, or a box, holding blocks and Columns; it goes only in the email itself.',
  properties: {
    type: { type: 'string', enum: [...NEWSLETTER_BLOCK_TYPES] },
    ...SETTINGS,
    ...COLUMNS,
    blocks: { type: 'array', items: IN_SECTION, description: 'Section: what it holds.' },
  },
  required: ['type'],
}
const PLACE = {
  before: { type: 'string', description: 'A block id: goes just before it.' },
  after: { type: 'string', description: 'A block id: goes just after it.' },
  into: {
    type: 'object',
    description: 'The end of a Section, or of one column of a Columns block, which then needs side.',
    properties: { block: { type: 'string' }, side: { type: 'string', enum: [...NEWSLETTER_COLUMN_SIDES] } },
    required: ['block'],
  },
}
const STYLE = {
  fontFamily: { type: 'string', description: 'A Google Fonts family, by its name.' },
  headingFontFamily: { type: 'string', description: 'The headings\' own Google Fonts family; left out, they use fontFamily.' },
  accentColor: { type: 'string', description: 'Buttons and links, as #rrggbb.' },
  backgroundColor: { type: 'string', description: 'The page behind the email, as #rrggbb.' },
  cardColor: { type: 'string', description: 'The card the email is written on, as #rrggbb; left out, white.' },
  textColor: { type: 'string', description: 'As #rrggbb.' },
  buttonShape: { type: 'string', enum: [...NEWSLETTER_BUTTON_SHAPES], description: 'Every button\'s corners.' },
}

const tool = (name: NewsletterDesignerToolName, description: string, properties: object, required: string[]) =>
  ({ type: 'function' as const, function: { name, description, parameters: { type: 'object', properties, required } } })

/** The tools as an OpenAI-compatible request declares them. Their enums are the contract's own lists. */
export const NEWSLETTER_DESIGNER_TOOLS = [
  tool('email_set', 'Replace the whole email: every block, in order, and optionally the style.', {
    blocks: { type: 'array', items: BLOCK },
    style: { type: 'object', properties: STYLE },
  }, ['blocks']),
  tool('email_insert_block', 'Add one block. With no place it goes last.', { block: BLOCK, ...PLACE }, ['block']),
  tool('email_update_block', 'Change a block\'s settings; name only what changes. An optional setting named null goes '
    + 'back to its default.', { id: { type: 'string' }, ...SETTINGS }, ['id']),
  tool('email_move_block', 'Move a block. With no place it goes last.', { id: { type: 'string' }, ...PLACE }, ['id']),
  tool('email_remove_block', 'Remove a block; a Section or a Columns block goes with what it holds.', {
    id: { type: 'string' },
  }, ['id']),
  tool('email_set_style', 'Change the email\'s fonts, colours or button shape; name only what changes.', STYLE, []),
  tool('email_set_subject', 'Change the subject line or the preview text; name only what changes.', {
    subject: { type: 'string' },
    previewText: { type: 'string', description: 'The line a mail app shows after the subject.' },
  }, []),
]
