import {
  NEWSLETTER_ALIGNS,
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_COLUMN_LAYOUTS,
  NEWSLETTER_COLUMN_SIDES,
  NEWSLETTER_SIZES,
  type NewsletterBlockType,
} from './newsletter-email.js'
import { NEWSLETTER_DESIGNER_LINK_RULE as LINK_RULE, type NewsletterDesignerToolName } from './newsletter-designer.js'

/**
 * The newsletter designer's seven tools as an OpenAI-compatible request
 * declares them: what the model is offered. Their enums are the contract's
 * own lists, and what a call's arguments must be is `newsletter-designer.ts`.
 */

const MARKUP = 'Markup: a blank line between paragraphs; "- " starts a list item, "1. " a numbered one, "> " a '
  + 'quotation; **bold**, *italic*, [the words](https://address).'

const SETTINGS = {
  text: { type: 'string', description: `Heading: plain words. Text: ${MARKUP}` },
  level: { type: 'string', enum: ['h1', 'h2'], description: 'Heading: h1 is the email\'s title, h2 a section.' },
  align: { type: 'string', enum: [...NEWSLETTER_ALIGNS] },
  label: { type: 'string', description: 'Button: its words.' },
  url: { type: 'string', description: `Button: where it leads. ${LINK_RULE}` },
  pictureId: {
    type: 'string',
    description: 'Picture: an id from the pictures listed. Left out, the block is a placeholder the person fills.',
  },
  alt: { type: 'string', description: 'Picture: what it shows, for a reader who cannot see it.' },
  link: { type: 'string', description: `Picture: where a press on it leads. ${LINK_RULE}` },
  width: { type: 'string', enum: ['full', 'half'], description: 'Picture.' },
  size: { type: 'string', enum: [...NEWSLETTER_SIZES], description: 'Logo.' },
  height: { type: 'string', enum: [...NEWSLETTER_SIZES], description: 'Spacer.' },
  layout: {
    type: 'string', enum: [...NEWSLETTER_COLUMN_LAYOUTS], description: 'Columns: thirds is three columns, the rest two.',
  },
  background: { type: 'string', description: 'Section: its band of colour, as #rrggbb. Text on it stays readable.' },
} as const

const HOLDERS = new Set<NewsletterBlockType>(['Columns', 'Section'])
const LEAF_TYPES = NEWSLETTER_BLOCK_TYPES.filter((type) => !HOLDERS.has(type))
const LEAF_SETTINGS = Object.fromEntries(
  Object.entries(SETTINGS).filter(([key]) => !['layout', 'background'].includes(key)),
)
const LEAF = {
  type: 'object',
  properties: { type: { type: 'string', enum: LEAF_TYPES }, ...LEAF_SETTINGS },
  required: ['type'],
}
const COLUMNS = {
  left: { type: 'array', items: LEAF },
  middle: { type: 'array', items: LEAF },
  right: { type: 'array', items: LEAF },
}
const IN_SECTION = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: [...LEAF_TYPES, 'Columns'] },
    ...Object.fromEntries(Object.entries(SETTINGS).filter(([key]) => key !== 'background')),
    ...COLUMNS,
  },
  required: ['type'],
}
const BLOCK = {
  type: 'object',
  description: 'A block: its type and that type\'s settings. Logo is the team\'s own logo. A Columns block holds '
    + 'blocks in left and right, and middle too when its layout is thirds. A Section is a band of colour across the '
    + 'email holding blocks and Columns; it goes only in the email itself.',
  properties: {
    type: { type: 'string', enum: [...NEWSLETTER_BLOCK_TYPES] },
    ...SETTINGS,
    ...COLUMNS,
    blocks: { type: 'array', items: IN_SECTION, description: 'Section: what the band holds.' },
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
  accentColor: { type: 'string', description: 'Buttons and links, as #rrggbb.' },
  backgroundColor: { type: 'string', description: 'The page behind the email, as #rrggbb.' },
  textColor: { type: 'string', description: 'As #rrggbb.' },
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
  tool('email_update_block', 'Change a block\'s settings; name only what changes.', {
    id: { type: 'string' }, ...SETTINGS,
  }, ['id']),
  tool('email_move_block', 'Move a block. With no place it goes last.', { id: { type: 'string' }, ...PLACE }, ['id']),
  tool('email_remove_block', 'Remove a block; a Section or a Columns block goes with what it holds.', {
    id: { type: 'string' },
  }, ['id']),
  tool('email_set_style', 'Change the email\'s font or colours; name only what changes.', STYLE, []),
  tool('email_set_subject', 'Change the subject line or the preview text; name only what changes.', {
    subject: { type: 'string' },
    previewText: { type: 'string', description: 'The line a mail app shows after the subject.' },
  }, []),
]
