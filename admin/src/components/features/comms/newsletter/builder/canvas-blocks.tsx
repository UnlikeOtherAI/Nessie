import type { CSSProperties, ReactNode } from 'react'
import {
  NEWSLETTER_EMAIL_METRICS as M,
  isNewsletterStockId,
  newsletterButtonLook,
  newsletterDividerLook,
  newsletterFontStack,
  newsletterHeadingType,
  newsletterLinkColor,
  newsletterPictureRadius,
  newsletterQuietColor,
  newsletterStockPath,
  type NewsletterAlign,
  type NewsletterBlock,
  type NewsletterPictureRef,
  type NewsletterSize,
} from '@nessie/schemas'

import { useEmailStyle, usePlace, type CanvasContext } from './canvas-place'

/**
 * The first blocks as the canvas draws them. The sent email is drawn by
 * `renderNewsletterHtml`; these exist so a block can be typed into and
 * dragged, and they take every size from the table that renderer reads
 * (`NEWSLETTER_EMAIL_METRICS`) and every colour nobody chose from the same
 * rules (`newsletter-email-look.ts`), worked out where the block sits
 * (`usePlace`), so a block is in the inbox what it is here
 * (docs/standards/newsletter.md → "The email").
 */

type PropsOf<Type extends NewsletterBlock['type']> = Omit<Extract<NewsletterBlock, { type: Type }>['props'], 'id'>

const justify = (align: NewsletterAlign): CSSProperties['justifyContent'] =>
  (align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start')

/** Where a block's picture is: the team's, else Nessie's from the admin's own origin, else none. */
export const canvasPictureUrl = (ref: NewsletterPictureRef, context: CanvasContext): string | null => {
  const origin = context.render.assetOrigin ?? ''
  return (ref.pictureId ? context.pictureUrl(ref.pictureId) : null)
    ?? (ref.stockId && isNewsletterStockId(ref.stockId) ? `${origin}${newsletterStockPath(ref.stockId)}` : null)
}

export const LogoBlock = ({ align, context, size }: PropsOf<'Logo'> & { context: CanvasContext }) => {
  const height = M.logo[size]
  return (
    <div style={{ display: 'flex', justifyContent: justify(align) }}>
      {context.logoUrl
        ? <img alt={context.teamName} src={context.logoUrl}
            style={{ borderRadius: 8, display: 'block', height, width: 'auto' }} />
        : <span style={{ fontSize: Math.round(height / 2.4), fontWeight: 700 }}>{context.teamName}</span>}
    </div>
  )
}

export const HeadingBlock = ({ align, color, level, text }: Omit<PropsOf<'Heading'>, 'text'> & { text: ReactNode }) => {
  const style = useEmailStyle()
  const type = newsletterHeadingType(level)
  const Tag = type.tag
  const own = style.headingFontFamily && style.headingFontFamily !== style.fontFamily ? style.headingFontFamily : null
  return (
    // The phone's smaller title is the sent email's own rule (`nl-display`, `nl-giant`).
    <Tag className={level === 'display' || level === 'giant' ? `nl-${level}` : undefined} style={{
      color, fontFamily: own ? newsletterFontStack(own) : undefined, fontSize: type.fontSize, fontWeight: 700,
      lineHeight: type.lineHeight, margin: 0, textAlign: align,
    }}>
      {text}
    </Tag>
  )
}

/** Rich text; the paragraph and list styles are the canvas stylesheet's, its links' colour the one that reads here. */
export const TextBlock = ({ color, html, quiet, size }: Omit<PropsOf<'Text'>, 'html'> & { html: ReactNode }) => {
  const style = useEmailStyle()
  const place = usePlace()
  return (
    <div className="nl-text" style={{
      ['--nl-link' as string]: newsletterLinkColor(style, place.surface),
      color: color ?? (quiet ? newsletterQuietColor(place.text, place.surface) : undefined),
      fontSize: M.text.sizes[size ?? 'md'], lineHeight: M.text.lineHeight,
    }}>
      {html}
    </div>
  )
}

export const PictureBlock = ({ align, alt, context, corners, pictureId, stockId, width }: PropsOf<'Picture'> & {
  context: CanvasContext
}) => {
  const place = usePlace()
  const url = canvasPictureUrl({ pictureId, stockId }, context)
  const radius = newsletterPictureRadius(corners, place.flush && width === 'full')
  return (
    <div style={{ display: 'flex', justifyContent: justify(align) }}>
      <div style={{ width: `${M.picture[width] * 100}%` }}>
        {url
          ? <img alt={alt} src={url} style={{ borderRadius: radius, display: 'block', height: 'auto', width: '100%' }} />
          : <div className="nl-picture-empty" style={{ borderRadius: radius }}>{context.labels.noPicture}</div>}
      </div>
    </div>
  )
}

/** A button as `newsletterButtonLook` draws it on what it sits on, in the email's own button shape. */
export const ButtonBlock = ({ align, color, label, look, size, width }: Omit<PropsOf<'Button'>, 'label' | 'url'> & {
  label: ReactNode
}) => {
  const style = useEmailStyle()
  const place = usePlace()
  const drawn = newsletterButtonLook(style, place.surface, { color, look, size, width })
  return (
    <div style={{ display: 'flex', justifyContent: justify(align) }}>
      <span style={{
        background: drawn.background ?? undefined,
        border: drawn.border ? `2px solid ${drawn.border}` : undefined,
        borderRadius: drawn.radius,
        boxSizing: 'border-box',
        color: drawn.color,
        display: drawn.full ? 'block' : 'inline-block',
        fontSize: drawn.fontSize,
        fontWeight: 700,
        lineHeight: 1.2,
        padding: `${drawn.paddingY}px ${drawn.paddingX}px`,
        textAlign: drawn.full ? 'center' : undefined,
        width: drawn.full ? '100%' : undefined,
      }}>
        {label}
      </span>
    </div>
  )
}

export const DividerBlock = ({ align, color, thickness, width }: PropsOf<'Divider'>) => {
  const look = newsletterDividerLook({ color, thickness, width })
  return (
    <div style={{ display: 'flex', justifyContent: justify(align ?? 'center') }}>
      <hr style={{ border: 0, borderTop: `${look.thickness}px solid ${look.color}`, margin: 0, width: look.width }} />
    </div>
  )
}

export const SpacerBlock = ({ height }: { height: NewsletterSize }) => <div style={{ height: M.spacer[height] }} />
