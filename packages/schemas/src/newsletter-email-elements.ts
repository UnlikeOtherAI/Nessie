import { z } from 'zod'

import {
  AlignSchema,
  LinkSchema,
  OwnColorSchema,
  PictureRefShape,
  SizeSchema,
  newsletterBlockSchema as block,
} from './newsletter-email-primitives.js'
import { NEWSLETTER_BUTTON_LOOKS, NEWSLETTER_PICTURE_CORNERS, NEWSLETTER_VALIGNS } from './newsletter-email-vocabulary.js'

/**
 * The elements: blocks that are one finished thing — a picture with words over
 * it, a quotation, a price list, a voucher — where the first blocks are the
 * parts such things were once assembled from (docs/standards/newsletter.md →
 * "The email"). Each is a single block wherever a single block may go. Their
 * words are plain text, never markup: only a Text block holds rich text.
 */

export const NEWSLETTER_ELEMENT_TYPES = [
  'Hero', 'Quote', 'Person', 'Stat', 'Badge', 'Menu', 'Steps', 'Table', 'Coupon', 'Rating', 'Event', 'Gallery',
  'Video', 'Feature', 'Progress', 'Faq', 'Price', 'Pricing', 'Product', 'Products',
] as const
export type NewsletterElementType = (typeof NEWSLETTER_ELEMENT_TYPES)[number]

export const NEWSLETTER_ELEMENT_LIMITS = {
  faqItems: 12, galleryPictures: 9, menuLinks: 8, pricingPlans: 4, productItems: 8, stepsItems: 10, tableRows: 30,
} as const

/** `auto` follows where the Hero sits: a dark veil on a dark email, a light one on a light email. */
export const NEWSLETTER_HERO_SHADES = ['dark', 'light', 'auto'] as const
/** `xl` is as tall as a cover: an upright picture keeps most of itself. */
export const NEWSLETTER_HERO_HEIGHTS = ['sm', 'md', 'lg', 'xl'] as const
export const NEWSLETTER_QUOTE_ALIGNS = ['left', 'center'] as const
export const NEWSLETTER_SIDE_LAYOUTS = ['side', 'stacked'] as const
export const NEWSLETTER_BADGE_SHAPES = ['pill', 'square'] as const
export const NEWSLETTER_MENU_SEPARATORS = ['none', 'dot', 'pipe'] as const
export const NEWSLETTER_STEP_MARKERS = ['number', 'check', 'dot'] as const
export const NEWSLETTER_TABLE_LOOKS = ['lines', 'striped', 'plain'] as const
/** `masonry` is columns of pictures, each as tall as it is, so the columns end unevenly like a wall of bricks. */
export const NEWSLETTER_GALLERY_LAYOUTS = ['row', 'grid', 'feature', 'masonry'] as const
export const NEWSLETTER_FAQ_LOOKS = ['lines', 'plain'] as const
/** What a grid of items does on a phone: one under another, or two across. */
export const NEWSLETTER_GRID_PHONE = ['stack', 'pair'] as const

const words = (most: number) => z.string().max(most)

/** A picture with a headline, a line and a button over it. In the email itself it runs edge to edge. */
const Hero = {
  ...PictureRefShape,
  align: AlignSchema,
  alt: words(300),
  buttonLabel: words(120),
  buttonUrl: LinkSchema,
  /** A few words above the heading: a date, a kind, an issue. */
  eyebrow: words(60).optional(),
  heading: words(300),
  height: z.enum(NEWSLETTER_HERO_HEIGHTS),
  /** Where the words sit over the picture, top to bottom; left out, the middle. */
  position: z.enum(NEWSLETTER_VALIGNS).optional(),
  /** The veil between the picture and the words: dark under white words, light under dark ones. */
  shade: z.enum(NEWSLETTER_HERO_SHADES),
  /** How much of the picture the veil hides; `md` keeps the words readable over any picture. */
  strength: SizeSchema.optional(),
  text: words(600),
}

/** What somebody said, and who: a customer, a colleague, a reviewer. */
const Quote = {
  ...PictureRefShape,
  align: z.enum(NEWSLETTER_QUOTE_ALIGNS),
  /** Set, the quotation sits in a box of this colour. */
  background: OwnColorSchema,
  markColor: OwnColorSchema,
  name: words(120),
  role: words(160),
  size: SizeSchema.optional(),
  text: words(1000),
}

/** A portrait with a name, a role and a line: an author, a colleague, a sign-off. */
const Person = {
  ...PictureRefShape,
  align: AlignSchema,
  layout: z.enum(NEWSLETTER_SIDE_LAYOUTS),
  name: words(120),
  role: words(160),
  size: SizeSchema.optional(),
  text: words(600),
}

/** A number that matters, and what it counts. */
const Stat = {
  align: AlignSchema, color: OwnColorSchema, label: words(120), size: SizeSchema.optional(), value: words(24),
}

/** A small label: New, Sale, a category. */
const Badge = {
  align: AlignSchema,
  color: OwnColorSchema,
  look: z.enum(NEWSLETTER_BUTTON_LOOKS).optional(),
  shape: z.enum(NEWSLETTER_BADGE_SHAPES).optional(),
  text: words(60),
}

/** A row of links: the site's sections, a footer's pages. */
const Menu = {
  align: AlignSchema,
  color: OwnColorSchema,
  links: z.array(z.object({ label: words(60), url: LinkSchema })).max(NEWSLETTER_ELEMENT_LIMITS.menuLinks),
  separator: z.enum(NEWSLETTER_MENU_SEPARATORS).optional(),
  size: SizeSchema.optional(),
}

/** Things in order, each with a mark: how it works, what to do next, what is included. */
const Steps = {
  color: OwnColorSchema,
  items: z.array(z.object({ text: words(600), title: words(160) })).max(NEWSLETTER_ELEMENT_LIMITS.stepsItems),
  marker: z.enum(NEWSLETTER_STEP_MARKERS),
}

/** Rows of a name and a value: prices, a timetable, the facts of a thing. */
const Table = {
  header: z.object({ label: words(120), value: words(120) }).optional(),
  look: z.enum(NEWSLETTER_TABLE_LOOKS).optional(),
  rows: z.array(z.object({ label: words(200), note: words(200).optional(), value: words(120) }))
    .max(NEWSLETTER_ELEMENT_LIMITS.tableRows),
  /** The last row is the total: set in bold under a heavier rule. */
  total: z.boolean().optional(),
}

/** A code to use at the till, in a box nobody can miss. */
const Coupon = {
  align: AlignSchema,
  background: OwnColorSchema,
  code: words(40),
  color: OwnColorSchema,
  note: words(300),
  title: words(160),
}

/** Stars out of five and the words beside them. */
const Rating = {
  align: AlignSchema,
  color: OwnColorSchema,
  size: SizeSchema.optional(),
  stars: z.number().int().min(1).max(5),
  text: words(300),
}

/** A date as a calendar leaf beside what happens on it. */
const Event = { color: OwnColorSchema, day: words(4), details: words(600), month: words(12), title: words(200) }

/** Several pictures as one: in a row, two across, one large over the rest, or a masonry wall. */
const Gallery = {
  corners: z.enum(NEWSLETTER_PICTURE_CORNERS).optional(),
  layout: z.enum(NEWSLETTER_GALLERY_LAYOUTS),
  pictures: z.array(z.object({ ...PictureRefShape, alt: words(300), link: LinkSchema }))
    .max(NEWSLETTER_ELEMENT_LIMITS.galleryPictures),
}

/** A film's still with a play mark, leading to where the film is. */
const Video = {
  ...PictureRefShape,
  alt: words(300),
  caption: words(200),
  corners: z.enum(NEWSLETTER_PICTURE_CORNERS).optional(),
  url: LinkSchema,
}

/** A symbol, a title and a line: one thing the reader gets. */
const Feature = {
  align: AlignSchema,
  color: OwnColorSchema,
  /** An emoji or a character, drawn in a tile. */
  icon: words(8),
  layout: z.enum(NEWSLETTER_SIDE_LAYOUTS),
  text: words(600),
  title: words(160),
}

/** How far along something is: a fund, a goal, a waiting list. */
const Progress = {
  caption: words(200), color: OwnColorSchema, label: words(160), value: z.number().int().min(0).max(100),
}

/** Questions people ask, each with its answer. */
const Faq = {
  items: z.array(z.object({ answer: words(1000), question: words(300) })).max(NEWSLETTER_ELEMENT_LIMITS.faqItems),
  look: z.enum(NEWSLETTER_FAQ_LOOKS).optional(),
}

/** What a thing costs, with what it cost before and a word about it. */
const Price = {
  align: AlignSchema,
  amount: words(24),
  color: OwnColorSchema,
  note: words(120),
  size: SizeSchema.optional(),
  was: words(24),
}

/** Plans side by side, each with its price, what it includes and a button; one may be the one to pick. */
const Pricing = {
  color: OwnColorSchema,
  plans: z.array(z.object({
    buttonLabel: words(120),
    buttonUrl: LinkSchema,
    featured: z.boolean().optional(),
    /** What the plan includes, a line each. */
    features: words(600),
    name: words(60),
    period: words(40),
    price: words(24),
  })).max(NEWSLETTER_ELEMENT_LIMITS.pricingPlans),
}

/** One thing for sale: its picture, name, price and button. `Products` is a grid of these. */
const ProductItem = {
  ...PictureRefShape,
  alt: words(300),
  buttonLabel: words(120),
  buttonUrl: LinkSchema,
  name: words(160),
  price: words(24),
  text: words(300),
  was: words(24),
}
const Product = {
  ...ProductItem,
  /** Set, the item is a card of this colour. */
  background: OwnColorSchema,
  /** The picture beside the words, or above them. */
  layout: z.enum(NEWSLETTER_SIDE_LAYOUTS),
  look: z.enum(NEWSLETTER_BUTTON_LOOKS).optional(),
}

/** Things for sale as a grid of cards: a picture, a name, a price and a button each. */
const Products = {
  /** Set, each item is a card of this colour. */
  background: OwnColorSchema,
  items: z.array(z.object(ProductItem)).max(NEWSLETTER_ELEMENT_LIMITS.productItems),
  look: z.enum(NEWSLETTER_BUTTON_LOOKS).optional(),
  perRow: z.number().int().min(2).max(4),
  phone: z.enum(NEWSLETTER_GRID_PHONE).optional(),
}

/** Each element's own settings, by its kind: the stored block and the form a model writes share them. */
export const NEWSLETTER_ELEMENT_SHAPES = {
  Badge, Coupon, Event, Faq, Feature, Gallery, Hero, Menu, Person, Price, Pricing, Product, Products, Progress, Quote,
  Rating, Stat, Steps, Table, Video,
} as const satisfies Record<NewsletterElementType, z.ZodRawShape>

export const NewsletterElementBlockSchemas = [
  block('Hero', Hero), block('Quote', Quote), block('Person', Person), block('Stat', Stat), block('Badge', Badge),
  block('Menu', Menu), block('Steps', Steps), block('Table', Table), block('Coupon', Coupon), block('Rating', Rating),
  block('Event', Event), block('Gallery', Gallery), block('Video', Video), block('Feature', Feature),
  block('Progress', Progress), block('Faq', Faq), block('Price', Price), block('Pricing', Pricing),
  block('Product', Product), block('Products', Products),
] as const

export type NewsletterElementBlock = z.infer<(typeof NewsletterElementBlockSchemas)[number]>
export type NewsletterElementOf<Type extends NewsletterElementType> = Extract<NewsletterElementBlock, { type: Type }>

export const isNewsletterElement = (entry: { type: string }): entry is NewsletterElementBlock =>
  (NEWSLETTER_ELEMENT_TYPES as readonly string[]).includes(entry.type)
