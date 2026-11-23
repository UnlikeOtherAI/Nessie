import {
  NEWSLETTER_DESIGN_CATEGORIES,
  NEWSLETTER_SOCIAL_NETWORKS,
  NEWSLETTER_STOCK_INDUSTRIES,
  NEWSLETTER_STOCK_SLOT_IDS,
  UiLanguageSchema,
} from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const NEWSLETTER_DESIGN_LIST_TOOL_ID = 'newsletter_design_list'
export const NEWSLETTER_DESIGN_READ_TOOL_ID = 'newsletter_design_read'
export const NEWSLETTER_DESIGN_USE_TOOL_ID = 'newsletter_design_use'
export const NEWSLETTER_STOCK_LIST_TOOL_ID = 'newsletter_stock_list'
export const NEWSLETTER_BRAND_READ_TOOL_ID = 'newsletter_brand_read'
export const NEWSLETTER_BRAND_UPDATE_TOOL_ID = 'newsletter_brand_update'

/**
 * Newsletter's design store and the team's brand for agents
 * (docs/standards/newsletter.md → "Agents"): what a person does in the store
 * of New campaign or Write the email, and in Settings › Brand, each calling
 * the function its click calls. Starting from a design writes a draft's email
 * as the content route writes it; nothing here sends.
 */
export const NEWSLETTER_DESIGN_TOOL_IDS = [
  NEWSLETTER_DESIGN_LIST_TOOL_ID,
  NEWSLETTER_DESIGN_READ_TOOL_ID,
  NEWSLETTER_DESIGN_USE_TOOL_ID,
  NEWSLETTER_STOCK_LIST_TOOL_ID,
  NEWSLETTER_BRAND_READ_TOOL_ID,
  NEWSLETTER_BRAND_UPDATE_TOOL_ID,
] as const

const LANGUAGE = {
  description: 'The language its words are in, as the email\'s readers read: the one the person writes to you in. '
    + 'Left out, the language the person you act for reads Nessie in.',
  enum: [...UiLanguageSchema.options], type: 'string',
}
const CHOICE = {
  designId: { description: 'A design id from newsletter_design_list.', type: 'string' },
  palette: { description: 'A colour scheme id the design lists; left out, its first.', type: 'string' },
  fonts: { description: 'A font pair\'s index the design lists; left out, 0.', type: 'integer', minimum: 0 },
  pictures: {
    description: 'Whose pictures fill it: a trade, "own" for the team\'s own (newsletter_brand_read), or "each" for '
      + 'the design\'s own mix. Left out, the team\'s trade, else "each".',
    enum: [...NEWSLETTER_STOCK_INDUSTRIES, 'own', 'each'], type: 'string',
  },
  language: LANGUAGE,
}

export const NEWSLETTER_DESIGN_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    category: 'newsletter',
    description: 'List Nessie\'s ready-made newsletter designs: id, kind, name, summary, colour schemes, font pairs '
      + 'and picture places. Narrow by kind, or by words of a name or summary in any language.',
    id: NEWSLETTER_DESIGN_LIST_TOOL_ID,
    label: 'List Newsletter Designs',
    parameters: {
      properties: {
        category: { enum: [...NEWSLETTER_DESIGN_CATEGORIES], type: 'string' },
        query: { description: 'Words to look for; small typing slips are forgiven.', type: 'string' },
        language: LANGUAGE,
      },
      type: 'object',
    },
    safe: true,
    summary: 'List newsletter designs to start an email from.',
  },
  {
    category: 'newsletter',
    description: 'Read one design with the team\'s brand: its colour schemes, font pairs, picture places and the '
      + 'email it becomes for the choice named, as blocks.',
    id: NEWSLETTER_DESIGN_READ_TOOL_ID,
    label: 'Read Newsletter Design',
    parameters: { properties: CHOICE, required: ['designId'], type: 'object' },
    safe: true,
    summary: 'Read a newsletter design and the email it makes.',
  },
  {
    category: 'newsletter',
    description: 'Replace a draft\'s email with a design, as the store\'s Use this design does. `baseRevision` is the '
      + '`contentRevision` you last read. The design\'s subject and preview text fill the campaign\'s where it has none.',
    id: NEWSLETTER_DESIGN_USE_TOOL_ID,
    label: 'Start Newsletter From Design',
    parameters: {
      properties: {
        campaignId: { description: 'The draft, from newsletter_campaign_list.', type: 'string' },
        baseRevision: { description: 'The contentRevision newsletter_campaign_read returned.', type: 'number' },
        ...CHOICE,
      },
      required: ['campaignId', 'baseRevision', 'designId'],
      type: 'object',
    },
    safe: false,
    summary: 'Start a draft newsletter\'s email from a design.',
  },
  {
    category: 'newsletter',
    description: 'List the trades and picture places of Nessie\'s stock pictures. A block\'s stockId is '
      + '"<trade>/<place>", for example food/hero-1.',
    id: NEWSLETTER_STOCK_LIST_TOOL_ID,
    label: 'List Newsletter Stock Pictures',
    parameters: { properties: {}, type: 'object' },
    safe: true,
    summary: 'List newsletter stock picture trades and places.',
  },
  {
    category: 'newsletter',
    description: 'Read the team\'s newsletter brand: its trade, its social pages and its own pictures by place, '
      + 'and the pictures folder\'s pictures to choose from, newest first. A picture gets into the folder when a '
      + 'person uploads it in the email builder or in Documents.',
    id: NEWSLETTER_BRAND_READ_TOOL_ID,
    label: 'Read Newsletter Brand',
    parameters: { properties: {}, type: 'object' },
    safe: true,
    summary: 'Read the team\'s newsletter brand.',
  },
  {
    category: 'newsletter',
    description: 'Change the team\'s newsletter brand, as Settings › Brand does. Each part named is replaced whole.',
    id: NEWSLETTER_BRAND_UPDATE_TOOL_ID,
    label: 'Update Newsletter Brand',
    parameters: {
      properties: {
        industry: { description: 'The team\'s trade, or null.', enum: [...NEWSLETTER_STOCK_INDUSTRIES, null],
          type: ['string', 'null'] },
        socialLinks: {
          description: 'Every page, in order: https:// addresses, mailto: for email.',
          items: { properties: { network: { enum: [...NEWSLETTER_SOCIAL_NETWORKS], type: 'string' },
            url: { type: 'string' } }, required: ['network', 'url'], type: 'object' },
          type: 'array',
        },
        ownPictures: {
          description: `Place → picture id from newsletter_brand_read, which lists the pictures folder's. Places: `
            + `${NEWSLETTER_STOCK_SLOT_IDS.join(', ')}.`,
          type: 'object',
        },
      },
      type: 'object',
    },
    safe: false,
    summary: 'Change the team\'s newsletter trade, pages or pictures.',
  },
]
