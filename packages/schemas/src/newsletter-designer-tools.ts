import { z } from 'zod'

import { NEWSLETTER_DESIGNER_LINK_RULE as LINK_RULE, type NewsletterDesignerToolName } from './newsletter-designer.js'
import { NEWSLETTER_AUTHORED_SETTINGS } from './newsletter-designer-authored.js'
import {
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_BUTTON_SHAPES,
  NEWSLETTER_COLUMN_SIDES,
  type NewsletterBlockType,
} from './newsletter-email.js'
import { NEWSLETTER_STOCK_INDUSTRIES, NEWSLETTER_STOCK_SLOT_IDS } from './newsletter-stock.js'

/**
 * The newsletter designer's seven tools as an OpenAI-compatible request
 * declares them: what the model is offered. Each setting's shape is read off
 * the contract's own schema (`NEWSLETTER_AUTHORED_SETTINGS`), so a block
 * added to the contract is offered the day it is added; what a call's
 * arguments must be is `newsletter-designer.ts`.
 */

const MARKUP = 'Markup: a blank line between paragraphs; "- " starts a list item, "1. " a numbered one, "> " a '
  + 'quotation; **bold**, *italic*, [the words](https://address).'

type Json = Record<string, unknown>

/** A setting's schema as JSON Schema: only the few shapes a block's settings take. */
const jsonOf = (field: z.ZodTypeAny): Json => {
  if (field instanceof z.ZodOptional || field instanceof z.ZodNullable) return jsonOf(field.unwrap())
  if (field instanceof z.ZodDefault) return jsonOf(field.removeDefault())
  if (field instanceof z.ZodEffects) return jsonOf(field.innerType())
  if (field instanceof z.ZodEnum) return { type: 'string', enum: [...field.options] }
  if (field instanceof z.ZodNumber) return { type: 'number' }
  if (field instanceof z.ZodBoolean) return { type: 'boolean' }
  if (field instanceof z.ZodArray) return { type: 'array', items: jsonOf(field.element) }
  if (field instanceof z.ZodObject) {
    return {
      type: 'object',
      properties: Object.fromEntries(Object.entries(field.shape as z.ZodRawShape).map(([key, inner]) => [key, jsonOf(inner)])),
    }
  }
  return { type: 'string' }
}

/** What a setting means, where its name does not say; a kind named before a colon speaks for that kind. */
const NOTES: Record<string, string> = {
  background: 'A colour as #rrggbb. Section: its colour; text on it stays readable. Card, Quote, Coupon, Product(s): drawn on a card of this colour.',
  border: 'An outline, as #rrggbb.',
  buttonUrl: LINK_RULE,
  cellBackground: 'Columns: draws each column as a card of this colour, as #rrggbb.',
  cellBorder: 'Columns: an outline around each column, as #rrggbb.',
  color: 'The block\'s own colour as #rrggbb. Left out, the colour that reads where it sits; a Button\'s is the accent.',
  features: 'Pricing plan: what it includes, one per line.',
  height: 'Spacer: sm, md or lg. Hero: sm, md, lg or xl (as tall as a cover).',
  flip: 'Columns: on a desktop the columns run right to left, while a phone stacks them as written; write the picture '
    + 'first and flip alternate rows, so pictures alternate sides yet always sit above their words on a phone. A column keeps '
    + 'its width as written: with wideLeft the first column is the wide one whichever side it shows on.',
  icon: 'Feature: an emoji or a single character.',
  layout: 'Columns: thirds is three columns (left, middle, right), quarters four (left, middle, middleRight, right), the '
    + 'rest two; narrowLeft and narrowRight are a quarter beside three quarters. Gallery: row, grid (two across), feature '
    + '(one large over the rest) or masonry; a row or grid wants pictures of one shape. Person, Feature, Product: side (picture beside words) or stacked.',
  level: 'Heading: giant and display are oversized titles, h1 the email\'s title, h2 a section, h3 a small heading.',
  link: `Where a press leads. ${LINK_RULE}`,
  links: 'Social: each a network and its url. Menu: each a label and its url.',
  padding: 'Section, Card: the space around what it holds; with none a full-width Picture meets the edges.',
  phone: 'Columns, Products: on a phone stack one under another (the default), keep side by side, or pair two across.',
  pictureId: 'An id from the pictures listed. Left out with no stockId, the picture is a placeholder the person fills.',
  position: 'Hero: where the words sit over the picture: top, middle (the default) or bottom.',
  quiet: 'Text: a quieter tone for a date, a caption or small print; it stays readable wherever it sits.',
  shade: 'Hero: the veil over the picture: dark under white words, light under dark words, auto whichever suits the email\'s colours.',
  shape: 'Section: a band from edge to edge (the default) or a box inside the margins. Badge: pill or square.',
  stockId: `One of Nessie's stock pictures, as industry/place. Industries: ${NEWSLETTER_STOCK_INDUSTRIES.join(', ')}. `
    + `Places: ${NEWSLETTER_STOCK_SLOT_IDS.join(', ')} (hero and wide are landscape scenes, story a smaller scene, item a `
    + 'square close-up, tall upright, person a portrait).',
  text: `Heading and the elements: plain words. Text: ${MARKUP}`,
  url: `Where it leads. ${LINK_RULE}`,
  width: 'Picture: full, half, third or quarter of the room. Button: auto or full. Divider: full, half or short.',
}

const merge = (one: Json | undefined, other: Json): Json => {
  if (!one) return other
  if (Array.isArray(one['enum']) && Array.isArray(other['enum'])) {
    return { ...one, enum: [...new Set([...one['enum'] as string[], ...other['enum'] as string[]])] }
  }
  const items = one['items'] as Json | undefined
  const more = other['items'] as Json | undefined
  if (items?.['properties'] && more?.['properties']) {
    return { ...one, items: { ...items, properties: { ...items['properties'] as Json, ...more['properties'] as Json } } }
  }
  return one
}

/** Every setting of the given kinds, by name: one name is one property, described for each kind that has it. */
const settingsOf = (types: readonly NewsletterBlockType[]): Record<string, Json> => {
  const found = new Map<string, { kinds: NewsletterBlockType[]; schema: Json }>()
  for (const type of types) {
    for (const [key, field] of Object.entries(NEWSLETTER_AUTHORED_SETTINGS[type])) {
      const known = found.get(key)
      found.set(key, { kinds: [...(known?.kinds ?? []), type], schema: merge(known?.schema, jsonOf(field)) })
    }
  }
  return Object.fromEntries([...found].map(([key, { kinds, schema }]) => [key, {
    ...schema,
    description: NOTES[key] ?? (kinds.length > 6 ? undefined : `${kinds.join(', ')}.`),
  }]))
}

const HOLDERS: readonly NewsletterBlockType[] = ['Columns', 'Section', 'Card']
const LEAF_TYPES = NEWSLETTER_BLOCK_TYPES.filter((type) => !HOLDERS.includes(type))
const LEAF = {
  type: 'object',
  properties: { type: { type: 'string', enum: LEAF_TYPES }, ...settingsOf(LEAF_TYPES) },
  required: ['type'],
}
/** What a column holds: single blocks, and Cards of single blocks. */
const IN_COLUMN = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: [...LEAF_TYPES, 'Card'] },
    ...settingsOf([...LEAF_TYPES, 'Card']),
    blocks: { type: 'array', items: LEAF, description: 'Card: what it holds.' },
  },
  required: ['type'],
}
const COLUMNS = Object.fromEntries(NEWSLETTER_COLUMN_SIDES.map((side) => [side, { type: 'array', items: IN_COLUMN }]))
const IN_SECTION = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: [...LEAF_TYPES, 'Card', 'Columns'] },
    ...settingsOf([...LEAF_TYPES, 'Card', 'Columns']),
    ...COLUMNS,
    blocks: { type: 'array', items: LEAF, description: 'Card: what it holds.' },
  },
  required: ['type'],
}
const BLOCK = {
  type: 'object',
  description: 'A block: its type and that type\'s settings. Logo is the team\'s own logo; Social a row of icons leading '
    + 'to the team\'s pages. Hero is a picture with a heading, text and button over it. Quote, Person, Stat, Badge, Menu, '
    + 'Steps, Table, Coupon, Rating, Event, Gallery, Video, Feature, Progress, Faq, Price, Pricing, Product and Products '
    + 'are finished elements with their own words as settings. Three blocks hold others: Columns holds single blocks and '
    + 'Cards in its columns; Card holds single blocks in blocks; Section — a band of colour across the email, or a box — '
    + 'holds blocks, Cards and Columns in blocks, and goes only in the email itself.',
  properties: {
    type: { type: 'string', enum: [...NEWSLETTER_BLOCK_TYPES] },
    ...settingsOf(NEWSLETTER_BLOCK_TYPES),
    ...COLUMNS,
    blocks: { type: 'array', items: IN_SECTION, description: 'Section, Card: what it holds.' },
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
    + 'back to its default.', { id: { type: 'string' }, ...settingsOf(NEWSLETTER_BLOCK_TYPES) }, ['id']),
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
