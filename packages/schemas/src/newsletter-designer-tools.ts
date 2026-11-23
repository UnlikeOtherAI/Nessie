import { z } from 'zod'

import { NEWSLETTER_DESIGNER_LINK_RULE as LINK_RULE, type NewsletterDesignerToolName } from './newsletter-designer.js'
import { NEWSLETTER_AUTHORED_SETTINGS } from './newsletter-designer-authored.js'
import {
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_BUTTON_SHAPES,
  NEWSLETTER_COLUMN_SIDES,
} from './newsletter-email.js'
import { NEWSLETTER_STOCK_INDUSTRIES, NEWSLETTER_STOCK_SLOT_IDS } from './newsletter-stock.js'

/**
 * The newsletter designer's seven tools as an OpenAI-compatible request
 * declares them: what the model is offered. A block is declared once, as a
 * type and whatever settings that type takes, and the settings of all
 * thirty-one types are written once, in words, in the block reference — read
 * off the contract's own schema (`NEWSLETTER_AUTHORED_SETTINGS`), so a block
 * added to the contract is offered the day it is added. Declaring every
 * setting as JSON Schema at every depth of every tool cost a request close to
 * a hundred thousand tokens; the reference costs about three. What a call's
 * arguments must be is `newsletter-designer.ts`, which refuses a wrong one
 * with the reason.
 */

const MARKUP = 'Markup: a blank line between paragraphs; "- " starts a list item, "1. " a numbered one, "> " a '
  + 'quotation; **bold**, *italic*, __underlined__, ~~struck~~, [the words](https://address).'

const bare = (field: z.ZodTypeAny): z.ZodTypeAny => {
  if (field instanceof z.ZodOptional || field instanceof z.ZodNullable) return bare(field.unwrap())
  if (field instanceof z.ZodDefault) return bare(field.removeDefault())
  if (field instanceof z.ZodEffects) return bare(field.innerType())
  return field
}

const shapeWords = (field: z.ZodTypeAny): string => {
  const inner = bare(field)
  if (inner instanceof z.ZodObject) {
    const settings = Object.entries(inner.shape as z.ZodRawShape).map(([key, value]) => settingWords(key, value))
    return `{${settings.join(', ')}}`
  }
  if (inner instanceof z.ZodArray) return `[${shapeWords(inner.element as z.ZodTypeAny)}]`
  if (inner instanceof z.ZodEnum) return (inner.options as string[]).join('|')
  return 'words'
}

/** A setting a block cannot be written without: one with no default and no leave to be left out. */
const needed = (field: z.ZodTypeAny): boolean => {
  if (field instanceof z.ZodOptional || field instanceof z.ZodNullable || field instanceof z.ZodDefault) return false
  return field instanceof z.ZodEffects ? needed(field.innerType() as z.ZodTypeAny) : true
}

/** A setting as the reference writes it: its name, and its choices or its shape where it is not plain words. */
function settingWords(name: string, field: z.ZodTypeAny, mark = false): string {
  const key = mark && needed(field) ? `${name}*` : name
  const inner = bare(field)
  if (inner instanceof z.ZodEnum) return `${key} (${(inner.options as string[]).join('|')})`
  if (inner instanceof z.ZodNumber) {
    return inner.minValue !== null && inner.maxValue !== null ? `${key} (${inner.minValue}–${inner.maxValue})`
      : `${key} (number)`
  }
  if (inner instanceof z.ZodBoolean) return `${key} (true|false)`
  if (inner instanceof z.ZodArray) return `${key} [${shapeWords(inner.element as z.ZodTypeAny)}]`
  if (inner instanceof z.ZodObject) return `${key} ${shapeWords(inner)}`
  return key
}

/** What a setting means, where its name does not say; a kind named before a colon speaks for that kind. */
const NOTES: Record<string, string> = {
  background: 'A colour as #rrggbb. Section: its colour; text on it stays readable. Card, Quote, Coupon, Product(s): '
    + 'drawn on a card of this colour.',
  border: 'An outline, as #rrggbb.',
  buttonUrl: LINK_RULE,
  cellBackground: 'Columns: draws each column as a card of this colour, as #rrggbb.',
  cellBorder: 'Columns: an outline around each column, as #rrggbb.',
  color: 'The block\'s own colour as #rrggbb. Left out, the colour that reads where it sits; a Button\'s is the accent.',
  features: 'Pricing plan: what it includes, one per line.',
  flip: 'Columns: on a desktop the columns run right to left, while a phone stacks them as written; write the picture '
    + 'first and flip alternate rows, so pictures alternate sides yet always sit above their words on a phone.',
  height: 'Spacer: sm, md or lg. Hero: sm, md, lg or xl (as tall as a cover).',
  icon: 'Feature: an emoji or a single character.',
  layout: 'Columns: thirds is three columns (left, middle, right), quarters four (left, middle, middleRight, right), the '
    + 'rest two; narrowLeft and narrowRight are a quarter beside three quarters. Gallery: row, grid (two across), feature '
    + '(one large over the rest) or masonry; a row or grid wants pictures of one shape. Person, Feature, Product: side '
    + '(picture beside words) or stacked.',
  level: 'Heading: giant and display are oversized titles, h1 the email\'s title, h2 a section, h3 a small heading.',
  link: `Where a press leads. ${LINK_RULE}`,
  padding: 'Section, Card: the space around what it holds; with none a full-width Picture meets the edges.',
  phone: 'On a phone. Columns: stack one under another (the default), keep side by side, or pair two across. '
    + 'Products: stack or pair.',
  pictureId: 'An id from the pictures listed. Left out with no stockId, the picture is a placeholder the person '
    + 'fills. In a change, null takes the team\'s picture away, which is also how a block changes to a stockId.',
  position: 'Hero: where the words sit over the picture: top, middle (the default) or bottom.',
  quiet: 'Text: a quieter tone for a date, a caption or small print; it stays readable wherever it sits.',
  shade: 'Hero: the veil over the picture: dark under white words, light under dark words, auto whichever suits the '
    + 'email\'s colours.',
  shape: 'Section: a band from edge to edge (the default) or a box inside the margins. Badge: pill or square.',
  stockId: 'One of Nessie\'s stock pictures, as industry/place, for example food/hero-1. Industries: '
    + `${NEWSLETTER_STOCK_INDUSTRIES.join(', ')}. Places: ${NEWSLETTER_STOCK_SLOT_IDS.join(', ')} (hero and wide are `
    + 'landscape scenes, story a smaller scene, item a square close-up, tall upright, person a portrait).',
  text: `Heading and the elements: plain words. Text: ${MARKUP}`,
  url: `Where it leads. ${LINK_RULE}`,
  width: 'Picture: full, half, third or quarter of the room. Button: auto or full. Divider: full, half or short.',
}

/**
 * Every block type and its settings, in words: the one place a model reads
 * what a block takes. It rides on `email_set`'s blocks, so whoever offers that
 * tool — the designer beside the canvas, an agent writing a campaign — offers
 * the reference with it.
 */
export const NEWSLETTER_DESIGNER_BLOCK_REFERENCE = [
  'Every block is an object: its "type" and that type\'s settings. A setting marked * must be given; any other may '
    + 'be left out and takes its default. The settings of each type, with a setting\'s choices in brackets:',
  ...NEWSLETTER_BLOCK_TYPES.map((type) => {
    const settings = Object.entries(NEWSLETTER_AUTHORED_SETTINGS[type])
      .map(([key, field]) => settingWords(key, field, true))
    return `- ${type}: ${settings.join(', ') || 'no settings'}`
  }),
  '',
  'Three types hold other blocks. Columns holds single blocks and Cards in its columns, each a list under '
    + `${NEWSLETTER_COLUMN_SIDES.join(', ')}. Card holds single blocks in "blocks". Section — a band of colour across the `
    + 'email, or a box — holds blocks, Cards and Columns in "blocks", and goes only in the email itself. Logo is the '
    + 'team\'s own logo; Social a row of icons leading to the team\'s pages; Hero a picture with a heading, text and '
    + 'button over it.',
  '',
  'What a setting means:',
  ...Object.entries(NOTES).map(([key, note]) => `- ${key}: ${note}`),
].join('\n')

/** A block's type, declared; what it holds and its settings are objects the reference describes. */
const HELD = { type: 'array', items: { type: 'object' } }
const BLOCK = {
  type: 'object',
  description: 'A block: its type and that type\'s settings, as email_set\'s block reference lists them.',
  properties: {
    type: { type: 'string', enum: [...NEWSLETTER_BLOCK_TYPES] },
    blocks: { ...HELD, description: 'Section, Card: what it holds.' },
    ...Object.fromEntries(NEWSLETTER_COLUMN_SIDES.map((side) => [side, HELD])),
  },
  required: ['type'],
}
const PLACE = {
  before: { type: 'string', description: 'A block id: goes just before it.' },
  after: { type: 'string', description: 'A block id: goes just after it.' },
  into: {
    type: 'object',
    description: 'The end of a Section or a Card, or of one column of a Columns block, which then needs side.',
    properties: { block: { type: 'string' }, side: { type: 'string', enum: [...NEWSLETTER_COLUMN_SIDES] } },
    required: ['block'],
  },
}
const STYLE = {
  fontFamily: { type: 'string', description: 'A Google Fonts family, by its name.' },
  headingFontFamily: {
    type: ['string', 'null'],
    description: 'The headings\' own Google Fonts family; left out, they use fontFamily. null goes back to that.',
  },
  accentColor: { type: 'string', description: 'Buttons and links, as #rrggbb.' },
  backgroundColor: { type: 'string', description: 'The page behind the email, as #rrggbb.' },
  cardColor: {
    type: ['string', 'null'], description: 'The card the email is written on, as #rrggbb; left out or null, white.',
  },
  textColor: { type: 'string', description: 'As #rrggbb.' },
  buttonShape: {
    type: ['string', 'null'], enum: [...NEWSLETTER_BUTTON_SHAPES, null],
    description: 'Every button\'s corners; null goes back to the default.',
  },
}

const tool = (name: NewsletterDesignerToolName, description: string, properties: object, required: string[]) =>
  ({ type: 'function' as const, function: { name, description, parameters: { type: 'object', properties, required } } })

/** The tools as an OpenAI-compatible request declares them. Their enums are the contract's own lists. */
export const NEWSLETTER_DESIGNER_TOOLS = [
  tool('email_set', 'Replace the whole email: every block, in order, and optionally the style. The subject line and '
    + 'preview text are not part of it: email_set_subject changes those.', {
    blocks: { type: 'array', items: BLOCK, description: NEWSLETTER_DESIGNER_BLOCK_REFERENCE },
    style: { type: 'object', properties: STYLE },
  }, ['blocks']),
  tool('email_insert_block', 'Add one block. With no place it goes last.', { block: BLOCK, ...PLACE }, ['block']),
  tool('email_update_block', 'Change a block\'s settings: its id, then only the settings that change, named as '
    + 'email_set\'s block reference names them for its type. An optional setting named null goes back to its default.',
  { id: { type: 'string' } }, ['id']),
  tool('email_move_block', 'Move a block. With no place it goes last.', { id: { type: 'string' }, ...PLACE }, ['id']),
  tool('email_remove_block', 'Remove a block; a Section, a Card or a Columns block goes with what it holds.', {
    id: { type: 'string' },
  }, ['id']),
  tool('email_set_style', 'Change the email\'s fonts, colours or button shape; name only what changes.', STYLE, []),
  tool('email_set_subject', 'Change the subject line or the preview text; name only what changes.', {
    subject: { type: 'string' },
    previewText: { type: 'string', description: 'The line a mail app shows after the subject.' },
  }, []),
]
