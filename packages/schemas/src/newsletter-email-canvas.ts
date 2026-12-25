import {
  NEWSLETTER_COLUMN_WIDTHS,
  NEWSLETTER_EMAIL_LIMITS,
  NEWSLETTER_EMAIL_METRICS as M,
  newsletterColumnSides,
  type NewsletterBlock,
  type NewsletterBlockType,
  type NewsletterEmailDocument,
} from './newsletter-email.js'
import type { UiLanguage } from './identity.js'
import {
  canvasBox, canvasCell, canvasRow, canvasSpace,
  type EmailCanvasBlock, type EmailCanvasEdges, type EmailCanvasFont, type EmailCanvasNode, type EmailCanvasPage,
  type EmailCanvasSlot,
} from './newsletter-email-canvas-model.js'
import { CANVAS_PAIR_PADDING, canvasElement } from './newsletter-email-canvas-elements.js'
import {
  canvasButton, canvasEdit, canvasLine, canvasOn, canvasPicture, canvasQuiet, canvasRichText, canvasWords,
  type CanvasAt,
} from './newsletter-email-canvas-parts.js'
import { newsletterSlotHolds, type NewsletterSlot } from './newsletter-email-edit.js'
import { isNewsletterElement } from './newsletter-email-elements.js'
import {
  newsletterCardColor, newsletterDividerLook, newsletterFooterColor, newsletterHeadingType, newsletterPictureRadius,
  newsletterSectionSpace, newsletterSocialTone,
} from './newsletter-email-look.js'
import { NEWSLETTER_BLOCK_TYPES } from './newsletter-email-vocabulary.js'
import { newsletterFooterWordsFor, newsletterSocialName } from './newsletter-email-words.js'
import { findNewsletterFont } from './newsletter-fonts.js'

export * from './newsletter-email-canvas-model.js'

/**
 * An email as the phone apps' canvas draws it. The web shows the sent HTML in
 * a frame; a phone has no web view, so the same document is reduced here to
 * words, pictures and boxes with the measurements and colour rules
 * `newsletter-email-render.ts` writes into its HTML
 * (docs/standards/newsletter.md → "The email on a phone").
 */

export type EmailCanvasInput = {
  /** The team has a logo to show; without one its name stands in. */
  hasLogo: boolean
  language: UiLanguage
  postalAddress: string
  teamName: string
}

/** The narrowest column whose picture grows with it on a phone; the renderer's `PHONE_FILL`. */
const PHONE_FILL = 150
const BOX_BORDER = 2
const all = (space: number): EmailCanvasEdges => [space, space, space, space]

/** The kinds that may not go in a place, by the rule the builder and an agent's tools follow. */
const refuses = (container: NewsletterSlot['container']): NewsletterBlockType[] =>
  NEWSLETTER_BLOCK_TYPES.filter((type) => !newsletterSlotHolds({ container }, type))

const slot = (
  id: string, container: NewsletterSlot['container'], blocks: readonly NewsletterBlock[], at: CanvasAt,
): EmailCanvasSlot =>
  ({ blocks: blocks.map((entry) => block(entry, at)), id, kind: 'slot', refuses: refuses(container) })

type Of<Type extends NewsletterBlock['type']> = Extract<NewsletterBlock, { type: Type }>

const section = (entry: Of<'Section'>, at: CanvasAt): EmailCanvasNode => {
  const { background, blocks, border, id } = entry.props
  const space = newsletterSectionSpace(entry.props)
  const room = space.box ? at.available - (border ? BOX_BORDER * 2 : 0) : M.width
  const inside = { ...canvasOn(at, background), available: room - space.paddingX * 2, flush: space.paddingX === 0 }
  const phoneX = space.paddingX > 0 ? M.cardPaddingPhone : 0
  return canvasBox([slot(`${id}:blocks`, 'section', blocks, inside)], {
    border: space.box && border ? { color: border, dashed: false, width: BOX_BORDER } : null, fill: background,
    padding: [space.paddingY, space.paddingX, space.paddingY, space.paddingX],
    phonePadding: [space.paddingY, phoneX, space.paddingY, phoneX], radius: space.box ? M.box.radius : 0,
  })
}

const card = (entry: Of<'Card'>, at: CanvasAt): EmailCanvasNode => {
  const { background, blocks, border, id, padding, radius } = entry.props
  const space = M.card.padding[padding ?? 'md']
  const available = at.available - space * 2 - (border ? 2 : 0)
  const inside = { ...canvasOn(at, background), available, flush: space === 0 }
  return canvasBox([slot(`${id}:blocks`, 'card', blocks, inside)], {
    border: border ? { color: border, dashed: false, width: 1 } : null, fill: background ?? null, padding: all(space),
    radius: M.card.radius[radius ?? 'md'],
  })
}

const columns = (entry: Of<'Columns'>, at: CanvasAt): EmailCanvasNode => {
  const { cellBackground, cellBorder, flip, id, layout, phone = 'stack', valign } = entry.props
  const sides = newsletterColumnSides(layout)
  const gapShare = M.columnGap / at.available
  const room = at.available - M.columnGap * (sides.length - 1)
  const drawn = Boolean(cellBackground || cellBorder)
  const inset = drawn ? M.cell.padding * 2 + (cellBorder ? 2 : 0) : 0
  const cells = sides.map((side, index) => {
    const pixels = room * (NEWSLETTER_COLUMN_WIDTHS[layout][index] ?? 0) / 100
    const inside = { ...canvasOn(at, cellBackground), available: Math.round(pixels) - inset, flush: false }
    return canvasCell('share', pixels / at.available, [slot(`${id}:${side}`, 'column', entry.props[side], inside)], {
      ...(drawn ? {
        border: cellBorder ? { color: cellBorder, dashed: false, width: 1 } : null, fill: cellBackground ?? null,
        padding: all(M.cell.padding), radius: M.cell.radius,
      } : {}),
      ...(phone === 'pair' ? { phonePadding: CANVAS_PAIR_PADDING } : {}), valign: valign ?? 'top',
    })
  })
  return canvasRow(cells, { flip: flip === true, gapShare, phone, stackGap: M.blockGap })
}

const picture = ({ props }: Of<'Picture'>, at: CanvasAt): EmailCanvasNode => {
  const width = Math.round(at.available * M.picture[props.width])
  const grows = props.width === 'full' && width >= PHONE_FILL
  return canvasPicture(props, {
    align: props.align, maxWidth: grows ? null : width, share: M.picture[props.width],
    radius: newsletterPictureRadius(props.corners, at.flush && props.width === 'full'),
  })
}

const nodesOf = (entry: NewsletterBlock, at: CanvasAt): EmailCanvasNode[] => {
  if (isNewsletterElement(entry)) return canvasElement(entry, at)
  switch (entry.type) {
    case 'Logo': {
      const { align, size } = entry.props
      const height = M.logo[size]
      return [at.logo
        ? canvasPicture({ alt: at.teamName, pictureId: null }, { align, height, radius: 8, ratio: 1, source: 'logo' })
        : canvasLine(at.teamName, at, { align, size: Math.round(height / 2.4), weight: 700 })]
    }
    case 'Heading': {
      const { align, color, level, text } = entry.props
      const type = newsletterHeadingType(level)
      const phoneSize = level === 'display' ? M.heading.displayPhone : level === 'giant' ? M.heading.giantPhone : undefined
      return [canvasLine(text, at, {
        align, color: color ?? at.text, edit: canvasEdit('text', NEWSLETTER_EMAIL_LIMITS.headingCharacters), face: 'heading',
        lineHeight: type.lineHeight, ...(phoneSize ? { phoneSize } : {}), size: type.fontSize, weight: 700,
      })]
    }
    case 'Text': {
      const { color, html, quiet, size } = entry.props
      return [canvasWords(canvasRichText(html, at), at, {
        color: color ?? (quiet ? canvasQuiet(at) : at.text), edit: canvasEdit('html', NEWSLETTER_EMAIL_LIMITS.textCharacters, true),
        size: M.text.sizes[size ?? 'md'],
      })]
    }
    case 'Picture': return [picture(entry, at)]
    case 'Button':
      return [canvasButton(entry.props, at, entry.props.align, canvasEdit('label', NEWSLETTER_EMAIL_LIMITS.buttonLabelCharacters))]
    case 'Social': {
      const { align, iconShape, links, size, tone } = entry.props
      if (links.length === 0) return []
      const square = M.social[size ?? 'md']
      const half = M.social.gap / 2
      const set = `${newsletterSocialTone(tone, at.surface)}${iconShape === 'circle' ? '-circle' : ''}`
      return [canvasRow(links.map(({ network }) => canvasCell('fixed', square + M.social.gap, [
        canvasPicture({ alt: newsletterSocialName(network, at.language), pictureId: null },
          { radius: 0, source: `social:${set}/${network}`, square }),
      ], { padding: [0, half, 0, half] })), { align, hug: true })]
    }
    case 'Columns': return [columns(entry, at)]
    case 'Section': return [section(entry, at)]
    case 'Card': return [card(entry, at)]
    case 'Divider': {
      const look = newsletterDividerLook(entry.props)
      return [{
        align: entry.props.align ?? 'center', color: look.color, kind: 'rule',
        length: look.width.endsWith('px') ? Number.parseInt(look.width, 10) : null, share: look.width === '50%' ? 0.5 : 1,
        thickness: look.thickness,
      }]
    }
    case 'Spacer': return [canvasSpace(M.spacer[entry.props.height])]
  }
}

const block = (entry: NewsletterBlock, at: CanvasAt, wide = false): EmailCanvasBlock =>
  ({ id: entry.props.id, nodes: nodesOf(entry, at), type: entry.type, wide })

const font = (family: string): EmailCanvasFont =>
  ({ category: findNewsletterFont(family)?.category ?? 'sans-serif', family })

/** The whole email: its page, its blocks and the footer nobody types. */
export const newsletterEmailCanvas = (document: NewsletterEmailDocument, input: EmailCanvasInput): EmailCanvasPage => {
  const style = document.root.props
  const at: CanvasAt = {
    available: M.width - M.cardPadding * 2, flush: false, language: input.language, logo: input.hasLogo, style,
    surface: newsletterCardColor(style), teamName: input.teamName, text: style.textColor,
  }
  const words = newsletterFooterWordsFor(input.language, input.teamName)
  const footer = (runs: Array<{ text: string; underline?: boolean }>) => ({ before: 0, indent: 0, runs })
  return {
    background: style.backgroundColor,
    blocks: document.content.map((entry) => {
      // A band and a hero run from edge to edge; a box keeps the email's margins.
      const wide = entry.type === 'Hero' || (entry.type === 'Section' && entry.props.shape !== 'box')
      return block(entry, entry.type === 'Hero' ? { ...at, available: M.width, flush: true } : at, wide)
    }),
    bodyFont: font(style.fontFamily),
    cardColor: at.surface,
    cardPadding: M.cardPadding,
    cardPaddingPhone: M.cardPaddingPhone,
    cardRadius: M.cardRadius,
    footer: canvasWords([
      footer([{ text: words.because }]),
      footer([{ text: words.unsubscribe, underline: true }, { text: ' \u00a0·\u00a0 ' }, { text: words.unsubscribeAll, underline: true }]),
      ...(input.postalAddress.trim() ? [footer([{ text: input.postalAddress.trim().replaceAll('\r\n', '\n') }])] : []),
    ], at, {
      align: 'center', color: newsletterFooterColor(style), lineHeight: M.footer.lineHeight, size: M.footer.fontSize,
    }),
    footerPaddingX: 16,
    gap: M.blockGap,
    headingFont: font(style.headingFontFamily ?? style.fontFamily),
    marginX: 12,
    marginY: M.pagePadding,
    phoneWidth: M.widthPhone,
    width: M.width,
  }
}
