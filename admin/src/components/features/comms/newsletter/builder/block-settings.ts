import {
  NEWSLETTER_ALIGNS,
  NEWSLETTER_BADGE_SHAPES,
  NEWSLETTER_BUTTON_LOOKS,
  NEWSLETTER_BUTTON_SHAPES,
  NEWSLETTER_BUTTON_WIDTHS,
  NEWSLETTER_CARD_RADII,
  NEWSLETTER_COLUMN_LAYOUTS,
  NEWSLETTER_DIVIDER_WIDTHS,
  NEWSLETTER_EMAIL_LIMITS as LIMITS,
  NEWSLETTER_ELEMENT_LIMITS as ELEMENT_LIMITS,
  NEWSLETTER_FAQ_LOOKS,
  NEWSLETTER_GALLERY_LAYOUTS,
  NEWSLETTER_GRID_PHONE,
  NEWSLETTER_HEADING_LEVELS,
  NEWSLETTER_HERO_HEIGHTS,
  NEWSLETTER_HERO_SHADES,
  NEWSLETTER_MENU_SEPARATORS,
  NEWSLETTER_PADDINGS,
  NEWSLETTER_PHONE_COLUMNS,
  NEWSLETTER_PICTURE_CORNERS,
  NEWSLETTER_PICTURE_WIDTHS,
  NEWSLETTER_QUOTE_ALIGNS,
  NEWSLETTER_SECTION_SHAPES,
  NEWSLETTER_SIDE_LAYOUTS,
  NEWSLETTER_SIZES,
  NEWSLETTER_SOCIAL_NETWORKS,
  NEWSLETTER_SOCIAL_SHAPES,
  NEWSLETTER_SOCIAL_TONES,
  NEWSLETTER_STEP_MARKERS,
  NEWSLETTER_TABLE_LOOKS,
  NEWSLETTER_VALIGNS,
  type NewsletterBlockType,
} from '@nessie/schemas/newsletter-email'

/**
 * Every block's settings, declared once: what each one is called, what kind of
 * field edits it, and the contract's own list or limit it is held to. The
 * builder's fields (`settings-fields.tsx`) and the current-page agent
 * (`newsletter-site-agent.ts`) are both made from this table, so a setting the
 * email gains is one line here.
 */

/** The lists a choice is made from, each the contract's own; values are labelled under `builder.choices.<list>`. */
export const CHOICES = {
  align: NEWSLETTER_ALIGNS,
  badgeShape: NEWSLETTER_BADGE_SHAPES,
  buttonLook: NEWSLETTER_BUTTON_LOOKS,
  buttonShape: NEWSLETTER_BUTTON_SHAPES,
  buttonWidth: NEWSLETTER_BUTTON_WIDTHS,
  cardRadius: NEWSLETTER_CARD_RADII,
  columnLayout: NEWSLETTER_COLUMN_LAYOUTS,
  corners: NEWSLETTER_PICTURE_CORNERS,
  dividerWidth: NEWSLETTER_DIVIDER_WIDTHS,
  faqLook: NEWSLETTER_FAQ_LOOKS,
  galleryLayout: NEWSLETTER_GALLERY_LAYOUTS,
  gridPhone: NEWSLETTER_GRID_PHONE,
  heroHeight: NEWSLETTER_HERO_HEIGHTS,
  heroShade: NEWSLETTER_HERO_SHADES,
  level: NEWSLETTER_HEADING_LEVELS,
  menuSeparator: NEWSLETTER_MENU_SEPARATORS,
  network: NEWSLETTER_SOCIAL_NETWORKS,
  padding: NEWSLETTER_PADDINGS,
  perRow: [2, 3, 4],
  phoneColumns: NEWSLETTER_PHONE_COLUMNS,
  pictureWidth: NEWSLETTER_PICTURE_WIDTHS,
  quoteAlign: NEWSLETTER_QUOTE_ALIGNS,
  sectionShape: NEWSLETTER_SECTION_SHAPES,
  sideLayout: NEWSLETTER_SIDE_LAYOUTS,
  size: NEWSLETTER_SIZES,
  socialShape: NEWSLETTER_SOCIAL_SHAPES,
  socialTone: NEWSLETTER_SOCIAL_TONES,
  stars: [1, 2, 3, 4, 5],
  stepMarker: NEWSLETTER_STEP_MARKERS,
  tableLook: NEWSLETTER_TABLE_LOOKS,
  valign: NEWSLETTER_VALIGNS,
} as const
export type ChoiceList = keyof typeof CHOICES
/** Lists of numbers: their values are their own labels. */
export const NUMBER_CHOICES = new Set<ChoiceList>(['perRow', 'stars'])

type Base = {
  key: string
  /** The field's name, under `builder.fields.<label>`. */
  label: string
  /** The canvas shows its value, so the page's agent may read it; links, descriptions and pictures it does not. */
  shown?: boolean
}

export type Setting =
  | Base & { kind: 'text'; max: number; /** Typed on the canvas too. */ inline?: boolean }
  | Base & { kind: 'lines'; max: number }
  | Base & { kind: 'link' }
  | Base & { kind: 'richtext' }
  /**
   * One of a list. `fallback` is what the email draws while nobody has chosen;
   * an optional choice without one has an Automatic choice, whose look depends
   * on where the block sits.
   */
  | Base & { fallback?: number | string; kind: 'choice'; list: ChoiceList; optional?: boolean }
  /** `automatic`: it may go back to the colour worked out from where the block sits. */
  | Base & { automatic: boolean; kind: 'colour' }
  | Base & { kind: 'number'; max: number; min: number }
  | Base & { kind: 'yesno' }
  /** `pictureId` and `stockId` together: one of the team's pictures, or one of Nessie's. */
  | Base & { kind: 'picture' }
  | Base & { item: readonly Setting[]; kind: 'list'; max: number; /** The item's key its summary shows. */ summary: string }
  /** Two words that are there together or not at all: a table's header row. */
  | Base & { item: readonly Setting[]; kind: 'pair' }

const text = (key: string, label: string, max: number, extra: { inline?: boolean } = {}): Setting =>
  ({ key, kind: 'text', label, max, shown: true, ...extra })
const lines = (key: string, label: string, max: number): Setting => ({ key, kind: 'lines', label, max, shown: true })
const link = (key: string, label = 'link'): Setting => ({ key, kind: 'link', label })
const alt = (): Setting => ({ key: 'alt', kind: 'text', label: 'alt', max: LIMITS.pictureAltCharacters })
const choice = (key: string, list: ChoiceList, extra: { fallback?: number | string; label?: string } = {}): Setting =>
  ({ key, kind: 'choice', label: extra.label ?? key, list, shown: true, ...extra, optional: extra.fallback !== undefined })
/** An optional choice whose unchosen look is worked out where the block sits. */
const automatic = (key: string, list: ChoiceList, label = key): Setting =>
  ({ key, kind: 'choice', label, list, optional: true, shown: true })
const colour = (key: string, label = key, automaticToo = true): Setting =>
  ({ automatic: automaticToo, key, kind: 'colour', label, shown: true })
const yesno = (key: string, label = key): Setting => ({ key, kind: 'yesno', label, shown: true })
const picture = (): Setting => ({ key: 'picture', kind: 'picture', label: 'picture' })
const align = choice('align', 'align')
const size = choice('size', 'size', { fallback: 'md' })

/** A thing for sale, alone or in a grid: its picture, its words, its price and its button. */
const SALE_ITEM: readonly Setting[] = [
  picture(), alt(), text('name', 'productName', 160), text('price', 'price', 24), text('was', 'was', 24),
  lines('text', 'description', 300), text('buttonLabel', 'buttonLabel', 120), link('buttonUrl', 'buttonUrl'),
]

export const BLOCK_SETTINGS: Record<NewsletterBlockType, readonly Setting[]> = {
  Logo: [choice('size', 'size'), align],
  Heading: [
    text('text', 'heading', LIMITS.headingCharacters, { inline: true }), choice('level', 'level'), align, colour('color'),
  ],
  Text: [
    { key: 'html', kind: 'richtext', label: 'text', shown: true }, size, yesno('quiet'), colour('color'),
  ],
  Picture: [
    picture(), alt(), link('link'), choice('width', 'pictureWidth', { label: 'width' }), automatic('corners', 'corners'), align,
  ],
  Button: [
    text('label', 'buttonLabel', LIMITS.buttonLabelCharacters, { inline: true }), link('url', 'buttonUrl'),
    choice('look', 'buttonLook', { fallback: 'filled', label: 'look' }), size,
    choice('width', 'buttonWidth', { fallback: 'auto', label: 'buttonWidth' }), align, colour('color'),
  ],
  Social: [
    {
      item: [choice('network', 'network'), link('url', 'profileUrl')], key: 'links', kind: 'list', label: 'socialLinks',
      max: LIMITS.socialLinks, shown: true, summary: 'network',
    },
    choice('iconShape', 'socialShape', { fallback: 'plain', label: 'iconShape' }), size,
    choice('tone', 'socialTone', { fallback: 'auto' }), align,
  ],
  Divider: [
    choice('thickness', 'size', { fallback: 'sm', label: 'thickness' }),
    choice('width', 'dividerWidth', { fallback: 'full', label: 'length' }), choice('align', 'align', { fallback: 'center' }),
    colour('color'),
  ],
  Spacer: [choice('height', 'size', { label: 'height' })],
  Section: [
    colour('background', 'bandColour', false), choice('shape', 'sectionShape', { fallback: 'band', label: 'shape' }),
    choice('padding', 'padding', { fallback: 'md', label: 'space' }), colour('border', 'border'),
  ],
  Card: [
    colour('background', 'cardBackground'), colour('border', 'border'),
    choice('padding', 'padding', { fallback: 'md', label: 'space' }),
    choice('radius', 'cardRadius', { fallback: 'md', label: 'corners' }),
  ],
  Columns: [
    choice('layout', 'columnLayout', { label: 'columnLayout' }), choice('valign', 'valign', { fallback: 'top' }),
    choice('phone', 'phoneColumns', { fallback: 'stack', label: 'phone' }), yesno('flip'),
    colour('cellBackground'), colour('cellBorder'),
  ],
  Hero: [
    picture(), alt(), text('eyebrow', 'eyebrow', 60), text('heading', 'heading', 300), lines('text', 'text', 600),
    text('buttonLabel', 'buttonLabel', 120),
    link('buttonUrl', 'buttonUrl'), choice('height', 'heroHeight', { label: 'height' }),
    choice('position', 'valign', { fallback: 'middle', label: 'position' }), choice('shade', 'heroShade', { label: 'shade' }),
    choice('strength', 'size', { fallback: 'md', label: 'strength' }), align,
  ],
  Quote: [
    lines('text', 'quotation', 1000), text('name', 'name', 120), text('role', 'role', 160), picture(),
    choice('align', 'quoteAlign'), size, colour('background', 'boxColour'), colour('markColor'),
  ],
  Person: [
    picture(), text('name', 'name', 120), text('role', 'role', 160), lines('text', 'text', 600),
    choice('layout', 'sideLayout', { label: 'arrangement' }), size, align,
  ],
  Stat: [text('value', 'number', 24), text('label', 'counts', 120), size, align, colour('color')],
  Badge: [
    text('text', 'badgeText', 60), choice('look', 'buttonLook', { fallback: 'filled', label: 'look' }),
    choice('shape', 'badgeShape', { fallback: 'pill', label: 'shape' }), align, colour('color'),
  ],
  Menu: [
    {
      item: [text('label', 'linkLabel', 60), link('url', 'link')], key: 'links', kind: 'list', label: 'menuLinks',
      max: ELEMENT_LIMITS.menuLinks, shown: true, summary: 'label',
    },
    choice('separator', 'menuSeparator', { fallback: 'dot', label: 'separator' }), size, align, colour('color'),
  ],
  Steps: [
    {
      item: [text('title', 'stepTitle', 160), lines('text', 'stepText', 600)], key: 'items', kind: 'list',
      label: 'steps', max: ELEMENT_LIMITS.stepsItems, shown: true, summary: 'title',
    },
    choice('marker', 'stepMarker', { label: 'marker' }), colour('color'),
  ],
  Table: [
    { item: [text('label', 'headerLabel', 120), text('value', 'headerValue', 120)], key: 'header', kind: 'pair',
      label: 'header', shown: true },
    {
      item: [text('label', 'rowLabel', 200), text('note', 'rowNote', 200), text('value', 'rowValue', 120)], key: 'rows',
      kind: 'list', label: 'rows', max: ELEMENT_LIMITS.tableRows, shown: true, summary: 'label',
    },
    choice('look', 'tableLook', { fallback: 'lines', label: 'look' }), yesno('total'),
  ],
  Coupon: [
    text('title', 'title', 160), text('code', 'code', 40), lines('note', 'note', 300), align, colour('background', 'boxColour'),
    colour('color'),
  ],
  Rating: [choice('stars', 'stars'), text('text', 'ratingText', 300), size, align, colour('color')],
  Event: [
    text('day', 'day', 4), text('month', 'month', 12), text('title', 'title', 200), lines('details', 'details', 600),
    colour('color'),
  ],
  Gallery: [
    {
      item: [picture(), alt(), link('link')], key: 'pictures', kind: 'list', label: 'pictures',
      max: ELEMENT_LIMITS.galleryPictures, summary: 'alt',
    },
    choice('layout', 'galleryLayout', { label: 'arrangement' }), choice('corners', 'corners', { fallback: 'rounded' }),
  ],
  Video: [
    picture(), alt(), link('url', 'filmUrl'), text('caption', 'caption', 200),
    choice('corners', 'corners', { fallback: 'rounded' }),
  ],
  Feature: [
    text('icon', 'symbol', 8), text('title', 'title', 160), lines('text', 'text', 600),
    choice('layout', 'sideLayout', { label: 'arrangement' }), align, colour('color'),
  ],
  Progress: [
    text('label', 'progressLabel', 160), { key: 'value', kind: 'number', label: 'percent', max: 100, min: 0, shown: true },
    text('caption', 'caption', 200), colour('color'),
  ],
  Faq: [
    {
      item: [text('question', 'question', 300), lines('answer', 'answer', 1000)], key: 'items', kind: 'list',
      label: 'questions', max: ELEMENT_LIMITS.faqItems, shown: true, summary: 'question',
    },
    choice('look', 'faqLook', { fallback: 'lines', label: 'look' }),
  ],
  Price: [
    text('amount', 'price', 24), text('was', 'was', 24), text('note', 'priceNote', 120), size, align, colour('color'),
  ],
  Pricing: [
    {
      item: [
        text('name', 'planName', 60), text('price', 'price', 24), text('period', 'period', 40),
        lines('features', 'features', 600), text('buttonLabel', 'buttonLabel', 120), link('buttonUrl', 'buttonUrl'),
        yesno('featured'),
      ],
      key: 'plans', kind: 'list', label: 'plans', max: ELEMENT_LIMITS.pricingPlans, shown: true, summary: 'name',
    },
    colour('color'),
  ],
  Product: [
    ...SALE_ITEM, choice('layout', 'sideLayout', { label: 'arrangement' }),
    choice('look', 'buttonLook', { fallback: 'filled', label: 'look' }), colour('background', 'cardBackground'),
  ],
  Products: [
    {
      item: SALE_ITEM, key: 'items', kind: 'list', label: 'products', max: ELEMENT_LIMITS.productItems, shown: true,
      summary: 'name',
    },
    choice('perRow', 'perRow'), choice('phone', 'gridPhone', { fallback: 'stack', label: 'phone' }),
    choice('look', 'buttonLook', { fallback: 'filled', label: 'look' }), colour('background', 'cardBackground'),
  ],
}

/** The keys a picture setting stands for in the stored block. */
export const PICTURE_KEYS = ['pictureId', 'stockId'] as const

/** The stored keys a block's settings write: a picture is two. */
export const settingKeys = (settings: readonly Setting[]): string[] =>
  settings.flatMap((setting) => (setting.kind === 'picture' ? [...PICTURE_KEYS] : [setting.key]))

/** A new item of a list, before anything is written in it. */
export const freshItem = (settings: readonly Setting[]): Record<string, unknown> =>
  Object.fromEntries(settings.flatMap((setting): Array<[string, unknown]> => {
    switch (setting.kind) {
      case 'picture': return [['pictureId', null]]
      case 'choice': return setting.optional ? [] : [[setting.key, CHOICES[setting.list][0]]]
      case 'yesno': case 'colour': case 'pair': return []
      case 'list': return [[setting.key, []]]
      case 'number': return [[setting.key, setting.min]]
      default: return [[setting.key, '']]
    }
  }))
