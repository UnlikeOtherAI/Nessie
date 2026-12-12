import { UiLanguageSchema, type UiLanguage } from './identity.js'
export type { UiLanguage } from './identity.js'
export type { NewsletterBrand } from './newsletter.js'
export type { NewsletterStockIndustry, NewsletterStockSlot } from './newsletter-stock.js'
export type {
  NewsletterAuthoredBlockInput, NewsletterAuthoredCardInput,
  NewsletterAuthoredColumnsInput, NewsletterAuthoredLeafInput,
} from './newsletter-designer-authored.js'
import { NEWSLETTER_LIMITS } from './newsletter.js'
import {
  NewsletterAuthoredBlockSchema,
  newsletterBlocksFromAuthored,
  type NewsletterAuthoredBlockInput,
} from './newsletter-designer.js'
import {
  NEWSLETTER_BUTTON_SHAPES,
  NewsletterEmailDocumentSchema,
  newsletterBlocks,
  type NewsletterBlockType,
  type NewsletterButtonShape,
  type NewsletterEmailDocument,
  type NewsletterSocialLink,
} from './newsletter-email.js'
import { auditNewsletterContrast } from './newsletter-email-audit.js'
import { newsletterBlockLinks, newsletterBlockPictures, newsletterContentWarnings } from './newsletter-email-read.js'
import { findNewsletterFont } from './newsletter-fonts.js'
import {
  NEWSLETTER_STOCK_INDUSTRIES,
  NEWSLETTER_STOCK_SLOTS,
  newsletterStockId,
  type NewsletterStockId,
  type NewsletterStockIndustry,
  type NewsletterStockSlot,
} from './newsletter-stock.js'

/**
 * A design: one of Nessie's own newsletter templates
 * (docs/standards/newsletter.md → "Designs"). One arrangement of blocks,
 * written once in the designer's form, that can be drawn in any of its
 * palettes and font pairs, in every language, with any industry's pictures or
 * a team's own. Nothing is stored of a design but the email it becomes when a
 * person starts a campaign from it. (A team's saved `NewsletterTemplate` is a
 * different thing: an email somebody kept.)
 */

export const NEWSLETTER_DESIGN_CATEGORIES = [
  'newsletter', 'announcement', 'promotion', 'event', 'welcome', 'story', 'catalogue', 'digest', 'seasonal', 'update',
] as const
export type NewsletterDesignCategory = (typeof NEWSLETTER_DESIGN_CATEGORIES)[number]

export const NEWSLETTER_DESIGN_LIMITS = {
  fonts: { max: 8, min: 3 },
  nameCharacters: 40,
  palettes: { max: 12, min: 6 },
  summaryCharacters: 140,
} as const

/**
 * One colour scheme: every colour the design draws in, by the job it does.
 * A design names jobs, never colours, so each palette recolours all of it.
 */
export type NewsletterDesignPalette = {
  /** Lower case, a word or two joined by a dash: what an address and a test call it. */
  id: string
  /** The page behind the email. */
  page: string
  /** The card the email is written on. */
  card: string
  /** Body text on the card. */
  text: string
  /** Buttons and links. */
  accent: string
  /** A quiet band or box behind part of the content. */
  soft: string
  /** A strong band: a header, a hero, a closing band. */
  bold: string
  /** A second, livelier colour: a strip, a badge, a button that must stand apart. */
  pop: string
  /** Rules and outlines. */
  line: string
}

export type NewsletterDesignFontPair = { body: string; heading: string }

/** The words every design has, beside its own. */
export type NewsletterDesignCopy = { name: string; previewText: string; subject: string; summary: string }

/** A Picture block's own picture, to spread into the block: the team's for that place, else the industry's. */
export type NewsletterDesignPicture = { pictureId: string | null; stockId?: NewsletterStockId }

export type NewsletterDesignBuildInput<Words> = {
  /** The palette being drawn. */
  c: NewsletterDesignPalette
  picture: (slot: NewsletterStockSlot) => NewsletterDesignPicture
  /** The team's own pages, for a Social block; a team that has named none gets the usual three, unaddressed. */
  social: NewsletterSocialLink[]
  /** The design's words in the language being drawn. */
  w: Words
}

export type NewsletterDesign<Words extends Record<string, string> = Record<string, string>> = {
  /** Lower case, words joined by dashes; never changes once shipped. */
  id: string
  buttonShape: NewsletterButtonShape
  category: NewsletterDesignCategory
  copy: Record<UiLanguage, NewsletterDesignCopy & Words>
  fonts: NewsletterDesignFontPair[]
  /** The industries it suits best; the first is the one it is shown with until a person picks theirs. */
  industries: NewsletterStockIndustry[]
  palettes: NewsletterDesignPalette[]
  build: (input: NewsletterDesignBuildInput<Words>) => NewsletterAuthoredBlockInput[]
}

/** Types a design's words from its English copy, so a missing word is a compile error. */
export const defineNewsletterDesign = <Words extends Record<string, string>>(
  design: NewsletterDesign<Words>,
): NewsletterDesign<Words> => design

/** What a Social block shows for a team that has named no pages yet. */
export const NEWSLETTER_DESIGN_SOCIAL: NewsletterSocialLink[] = [
  { network: 'facebook', url: '' }, { network: 'instagram', url: '' }, { network: 'linkedin', url: '' },
]

export type NewsletterDesignChoice = {
  /** The index of a font pair; the first when left out or out of range. */
  fonts?: number
  /** The industry whose pictures fill the places the team's own do not. */
  industry?: NewsletterStockIndustry | null
  language: UiLanguage
  newId?: (type: NewsletterBlockType) => string
  /** The team's own pictures by place: Documents page ids of its pictures folder. */
  ownPictures?: Partial<Record<NewsletterStockSlot, string>>
  /** A palette's id; the first when left out or unknown. */
  palette?: string
  social?: NewsletterSocialLink[]
}

export type NewsletterDesignEmail = { document: NewsletterEmailDocument; previewText: string; subject: string }

/**
 * The email a design becomes for one choice of palette, fonts, language and
 * pictures. Throws on a design that is not valid.
 */
export const instantiateNewsletterDesign = <Words extends Record<string, string>>(
  design: NewsletterDesign<Words>,
  choice: NewsletterDesignChoice,
): NewsletterDesignEmail => {
  const palette = design.palettes.find((entry) => entry.id === choice.palette) ?? design.palettes[0]
  const fonts = design.fonts[choice.fonts ?? 0] ?? design.fonts[0]
  if (!palette || !fonts) throw new Error(`Design "${design.id}" has no palette or no fonts.`)
  const words = design.copy[choice.language]
  const picture = (slot: NewsletterStockSlot): NewsletterDesignPicture => {
    const own = choice.ownPictures?.[slot]
    if (own) return { pictureId: own }
    return choice.industry
      ? { pictureId: null, stockId: newsletterStockId(choice.industry, slot) }
      : { pictureId: null }
  }
  const social = choice.social && choice.social.length > 0 ? choice.social : NEWSLETTER_DESIGN_SOCIAL
  const authored = NewsletterAuthoredBlockSchema.array().parse(design.build({ c: palette, picture, social, w: words }))
  const document = NewsletterEmailDocumentSchema.parse({
    content: newsletterBlocksFromAuthored(authored, choice.newId),
    root: {
      props: {
        accentColor: palette.accent,
        backgroundColor: palette.page,
        buttonShape: design.buttonShape,
        cardColor: palette.card,
        fontFamily: fonts.body,
        headingFontFamily: fonts.heading,
        textColor: palette.text,
      },
    },
  })
  return { document, previewText: words.previewText, subject: words.subject }
}

const UI_LANGUAGES = UiLanguageSchema.options
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/
const HEX = /^#[0-9a-f]{6}$/
const PALETTE_COLOURS = ['page', 'card', 'text', 'accent', 'soft', 'bold', 'pop', 'line'] as const

const problemsOf = <Words extends Record<string, string>>(design: NewsletterDesign<Words>): string[] => {
  const problems: string[] = []
  const say = (problem: string) => { problems.push(problem) }
  if (!SLUG.test(design.id)) say(`id "${design.id}" is not lower-case words joined by dashes`)
  if (!(NEWSLETTER_DESIGN_CATEGORIES as readonly string[]).includes(design.category)) say(`category "${design.category}" is not one of the categories`)
  if (!(NEWSLETTER_BUTTON_SHAPES as readonly string[]).includes(design.buttonShape)) say('buttonShape is not one of the shapes')
  if (design.industries.length === 0) say('no industry is named')
  for (const industry of design.industries) {
    if (!(NEWSLETTER_STOCK_INDUSTRIES as readonly string[]).includes(industry)) say(`industry "${industry}" does not exist`)
  }

  const { fonts: fontLimits, palettes: paletteLimits } = NEWSLETTER_DESIGN_LIMITS
  if (design.palettes.length < paletteLimits.min || design.palettes.length > paletteLimits.max) {
    say(`${design.palettes.length} palettes; a design has ${paletteLimits.min} to ${paletteLimits.max}`)
  }
  const paletteIds = design.palettes.map((palette) => palette.id)
  if (new Set(paletteIds).size !== paletteIds.length) say('two palettes share an id')
  const signatures = design.palettes.map((palette) => PALETTE_COLOURS.map((key) => palette[key]).join())
  if (new Set(signatures).size !== signatures.length) say('two palettes are the same colours')
  for (const palette of design.palettes) {
    if (!SLUG.test(palette.id)) say(`palette id "${palette.id}" is not lower-case words joined by dashes`)
    for (const key of PALETTE_COLOURS) {
      if (!HEX.test(palette[key] ?? '')) say(`palette "${palette.id}": ${key} is not a lower-case #rrggbb colour`)
    }
  }

  if (design.fonts.length < fontLimits.min || design.fonts.length > fontLimits.max) {
    say(`${design.fonts.length} font pairs; a design has ${fontLimits.min} to ${fontLimits.max}`)
  }
  const pairs = design.fonts.map((pair) => `${pair.heading}/${pair.body}`)
  if (new Set(pairs).size !== pairs.length) say('two font pairs are the same')
  for (const pair of design.fonts) {
    for (const family of [pair.heading, pair.body]) {
      if (!findNewsletterFont(family)) say(`"${family}" is not a Google Fonts family (the name is case-sensitive)`)
    }
  }

  const english = design.copy['en-GB']
  const keys = english ? Object.keys(english).sort() : []
  for (const language of UI_LANGUAGES) {
    const words: Record<string, string> | undefined = design.copy[language]
    if (!words) { say(`copy has no "${language}"`); continue }
    if (Object.keys(words).sort().join() !== keys.join()) say(`copy "${language}" does not have the same words as "en-GB"`)
    for (const [key, value] of Object.entries(words)) {
      if (typeof value !== 'string' || !value.trim()) say(`copy "${language}": "${key}" is empty`)
    }
    if ((words['name'] ?? '').length > NEWSLETTER_DESIGN_LIMITS.nameCharacters) say(`copy "${language}": the name is longer than ${NEWSLETTER_DESIGN_LIMITS.nameCharacters} characters`)
    if ((words['summary'] ?? '').length > NEWSLETTER_DESIGN_LIMITS.summaryCharacters) say(`copy "${language}": the summary is longer than ${NEWSLETTER_DESIGN_LIMITS.summaryCharacters} characters`)
    if ((words['subject'] ?? '').length > NEWSLETTER_LIMITS.subjectCharacters) say(`copy "${language}": the subject is too long`)
    if ((words['previewText'] ?? '').length > NEWSLETTER_LIMITS.previewTextCharacters) say(`copy "${language}": the preview text is too long`)
  }
  if (problems.length > 0) return problems

  const industry = design.industries[0] ?? null
  let counter = 0
  const newId = (type: NewsletterBlockType) => `${type}-${++counter}`
  const shapes = new Set<string>()
  for (const language of UI_LANGUAGES) {
    for (const palette of design.palettes) {
      counter = 0
      let email: NewsletterDesignEmail
      try {
        email = instantiateNewsletterDesign(design, { industry, language, newId, palette: palette.id })
      } catch (error) {
        say(`palette "${palette.id}", ${language}: ${error instanceof Error ? error.message : String(error)}`)
        return problems
      }
      const blocks = newsletterBlocks(email.document)
      shapes.add(blocks.map((entry) => entry.type).join())
      if (language !== 'en-GB') continue
      for (const issue of auditNewsletterContrast(email.document)) {
        say(`palette "${palette.id}": ${issue.what} of ${issue.blockId} is ${issue.foreground} on ${issue.background}, `
          + `contrast ${issue.ratio} where ${issue.needed} is needed`)
      }
      if (palette !== design.palettes[0]) continue
      if (newsletterContentWarnings(email.document).includes('emptyText')) say('a Heading or a Text block is empty')
      for (const entry of blocks) {
        if (newsletterBlockPictures(entry).some((picture) => picture.pictureId)) {
          say(`${entry.props.id}: a picture comes from picture(slot), never a page id`)
        }
        if (entry.type === 'Picture' && !entry.props.stockId) say(`${entry.props.id}: a Picture takes its picture from picture(slot)`)
        if ((entry.type === 'Picture' || entry.type === 'Hero' || entry.type === 'Video') && !entry.props.alt.trim()) {
          say(`${entry.props.id}: a picture says what it shows (alt)`)
        }
        if (entry.type !== 'Social' && entry.type !== 'Text' && newsletterBlockLinks(entry).some((link) => link.url.trim())) {
          say(`${entry.props.id}: a design's buttons and links have no address; the person writes it`)
        }
      }
    }
  }
  if (shapes.size > 1) say('the blocks differ between languages or palettes; only words and colours may')
  return problems
}

/** Everything that keeps a design from shipping; nothing when it may. */
export const validateNewsletterDesign = <Words extends Record<string, string>>(
  design: NewsletterDesign<Words>,
): string[] => {
  try {
    return problemsOf(design)
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)]
  }
}

/** The places a design's pictures fill, each once, in reading order. */
export const newsletterDesignSlots = <Words extends Record<string, string>>(
  design: NewsletterDesign<Words>,
): NewsletterStockSlot[] => {
  const used: NewsletterStockSlot[] = []
  const palette = design.palettes[0]
  if (!palette) return used
  design.build({
    c: palette,
    picture: (slot) => {
      if (Object.hasOwn(NEWSLETTER_STOCK_SLOTS, slot) && !used.includes(slot)) used.push(slot)
      return { pictureId: null }
    },
    social: NEWSLETTER_DESIGN_SOCIAL,
    w: design.copy['en-GB'],
  })
  return used
}
