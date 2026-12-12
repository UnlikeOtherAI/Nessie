/**
 * The words an email's blocks and settings are named in: every list the
 * contract (`newsletter-email.ts`), the builder's settings and an agent's
 * tools choose from (docs/standards/newsletter.md → "The email").
 */

export const NEWSLETTER_ALIGNS = ['left', 'center', 'right'] as const
export type NewsletterAlign = (typeof NEWSLETTER_ALIGNS)[number]

export const NEWSLETTER_BLOCK_TYPES = [
  'Logo', 'Heading', 'Text', 'Picture', 'Button', 'Social', 'Columns', 'Section', 'Card', 'Divider', 'Spacer',
  // The elements (`newsletter-email-elements.ts`).
  'Hero', 'Quote', 'Person', 'Stat', 'Badge', 'Menu', 'Steps', 'Table', 'Coupon', 'Rating', 'Event', 'Gallery',
  'Video', 'Feature', 'Progress', 'Faq', 'Price', 'Pricing', 'Product', 'Products',
] as const
export type NewsletterBlockType = (typeof NEWSLETTER_BLOCK_TYPES)[number]

export const NEWSLETTER_SIZES = ['sm', 'md', 'lg'] as const
export type NewsletterSize = (typeof NEWSLETTER_SIZES)[number]

export const NEWSLETTER_COLUMN_LAYOUTS = [
  'equal', 'wideLeft', 'wideRight', 'narrowLeft', 'narrowRight', 'thirds', 'quarters',
] as const
export type NewsletterColumnLayout = (typeof NEWSLETTER_COLUMN_LAYOUTS)[number]

/** A Columns block's places, left to right. Two columns use the outer two; four use `middleRight` as well. */
export const NEWSLETTER_COLUMN_SIDES = ['left', 'middle', 'middleRight', 'right'] as const
export type NewsletterColumnSide = (typeof NEWSLETTER_COLUMN_SIDES)[number]

/** `giant` and `display` are titles larger than a heading: a date, a price, the one line of a cover. */
export const NEWSLETTER_HEADING_LEVELS = ['giant', 'display', 'h1', 'h2', 'h3'] as const
export type NewsletterHeadingLevel = (typeof NEWSLETTER_HEADING_LEVELS)[number]

export const NEWSLETTER_PICTURE_WIDTHS = ['full', 'half', 'third', 'quarter'] as const
export type NewsletterPictureWidth = (typeof NEWSLETTER_PICTURE_WIDTHS)[number]

export const NEWSLETTER_PICTURE_CORNERS = ['square', 'rounded', 'circle'] as const
export type NewsletterPictureCorners = (typeof NEWSLETTER_PICTURE_CORNERS)[number]

export const NEWSLETTER_BUTTON_LOOKS = ['filled', 'outline'] as const
export type NewsletterButtonLook = (typeof NEWSLETTER_BUTTON_LOOKS)[number]
export const NEWSLETTER_BUTTON_WIDTHS = ['auto', 'full'] as const
export type NewsletterButtonWidth = (typeof NEWSLETTER_BUTTON_WIDTHS)[number]
/** One shape for every button of an email: it is the email's style, not a block's. */
export const NEWSLETTER_BUTTON_SHAPES = ['square', 'rounded', 'pill'] as const
export type NewsletterButtonShape = (typeof NEWSLETTER_BUTTON_SHAPES)[number]

export const NEWSLETTER_DIVIDER_WIDTHS = ['full', 'half', 'short'] as const
export type NewsletterDividerWidth = (typeof NEWSLETTER_DIVIDER_WIDTHS)[number]

/** A Section is a band across the email, or a box inside its margins. */
export const NEWSLETTER_SECTION_SHAPES = ['band', 'box'] as const
export type NewsletterSectionShape = (typeof NEWSLETTER_SECTION_SHAPES)[number]
export const NEWSLETTER_PADDINGS = ['none', 'sm', 'md', 'lg'] as const
export type NewsletterPadding = (typeof NEWSLETTER_PADDINGS)[number]

/** The blocks that hold others. A Section sits in the email itself; a Card goes wherever a single block does. */
export const NEWSLETTER_CONTAINER_TYPES = ['Section', 'Columns', 'Card'] as const
export const NEWSLETTER_CARD_RADII = ['none', 'md', 'lg'] as const
export type NewsletterCardRadius = (typeof NEWSLETTER_CARD_RADII)[number]

export const NEWSLETTER_VALIGNS = ['top', 'middle', 'bottom'] as const
export type NewsletterValign = (typeof NEWSLETTER_VALIGNS)[number]
/** What columns do on a phone: one under another, side by side as on a desktop, or two across. */
export const NEWSLETTER_PHONE_COLUMNS = ['stack', 'keep', 'pair'] as const
export type NewsletterPhoneColumns = (typeof NEWSLETTER_PHONE_COLUMNS)[number]

/** The places a Social block's icons lead. `website` and `email` are the team's own. */
export const NEWSLETTER_SOCIAL_NETWORKS = [
  'facebook', 'instagram', 'x', 'linkedin', 'youtube', 'tiktok', 'threads', 'pinterest', 'whatsapp', 'telegram',
  'github', 'discord', 'bluesky', 'mastodon', 'spotify', 'website', 'email',
] as const
export type NewsletterSocialNetwork = (typeof NEWSLETTER_SOCIAL_NETWORKS)[number]

/** `auto` is the tone that reads on what the icons sit on. */
export const NEWSLETTER_SOCIAL_TONES = ['auto', 'dark', 'light'] as const
export type NewsletterSocialTone = (typeof NEWSLETTER_SOCIAL_TONES)[number]
export const NEWSLETTER_SOCIAL_SHAPES = ['plain', 'circle'] as const
export type NewsletterSocialShape = (typeof NEWSLETTER_SOCIAL_SHAPES)[number]

/** What a network is called; `website` and `email` are worded in the sender's language instead. */
export const NEWSLETTER_SOCIAL_NAMES: Record<Exclude<NewsletterSocialNetwork, 'email' | 'website'>, string> = {
  bluesky: 'Bluesky', discord: 'Discord', facebook: 'Facebook', github: 'GitHub', instagram: 'Instagram',
  linkedin: 'LinkedIn', mastodon: 'Mastodon', pinterest: 'Pinterest', spotify: 'Spotify', telegram: 'Telegram',
  threads: 'Threads', tiktok: 'TikTok', whatsapp: 'WhatsApp', x: 'X', youtube: 'YouTube',
}
