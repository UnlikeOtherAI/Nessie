import type { CSSProperties, ReactNode } from 'react'
import {
  NEWSLETTER_COLUMN_WIDTHS,
  NEWSLETTER_EMAIL_METRICS as M,
  type NewsletterAlign,
  type NewsletterColumnLayout,
  type NewsletterSize,
} from '@nessie/schemas'

/**
 * The blocks as the canvas draws them. The sent email is drawn by
 * `renderNewsletterHtml`; these exist so a block can be typed into and
 * dragged, and they take every size from the same table that renderer reads
 * (`NEWSLETTER_EMAIL_METRICS`), so a block is the size in the inbox that it
 * is here (docs/standards/newsletter.md → "The email").
 */

/** What the canvas knows beyond the document: whose email it is and where its pictures are. */
export type CanvasContext = {
  /** The words of an empty picture frame. */
  labels: { noPicture: string }
  logoUrl: string | null
  pictureUrl: (pictureId: string) => string | null
  teamName: string
}

const justify = (align: NewsletterAlign): CSSProperties['justifyContent'] =>
  (align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start')

export const LogoBlock = ({ align, context, size }: {
  align: NewsletterAlign
  context: CanvasContext
  size: NewsletterSize
}) => {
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

export const HeadingBlock = ({ align, level, text }: {
  align: NewsletterAlign
  level: 'h1' | 'h2'
  text: ReactNode
}) => {
  const Tag = level
  const type = M.heading[level]
  return (
    <Tag style={{ fontSize: type.fontSize, fontWeight: 700, lineHeight: type.lineHeight, margin: 0, textAlign: align }}>
      {text}
    </Tag>
  )
}

/** Rich text; the paragraph, list and link styles are the canvas stylesheet's (`canvasCss`). */
export const TextBlock = ({ html }: { html: ReactNode }) => (
  <div className="nl-text" style={{ fontSize: M.text.fontSize, lineHeight: M.text.lineHeight }}>{html}</div>
)

export const PictureBlock = ({ align, alt, context, pictureId, width }: {
  align: NewsletterAlign
  alt: string
  context: CanvasContext
  pictureId: string | null
  width: 'full' | 'half'
}) => {
  const url = pictureId ? context.pictureUrl(pictureId) : null
  return (
    <div style={{ display: 'flex', justifyContent: justify(align) }}>
      <div style={{ width: width === 'half' ? '50%' : '100%' }}>
        {url
          ? <img alt={alt} src={url} style={{ borderRadius: 4, display: 'block', height: 'auto', width: '100%' }} />
          : <div className="nl-picture-empty">{context.labels.noPicture}</div>}
      </div>
    </div>
  )
}

/** The accent and the colour its label is readable in come from the page (`--nl-accent`, `--nl-accent-text`). */
export const ButtonBlock = ({ align, label }: { align: NewsletterAlign; label: ReactNode }) => (
  <div style={{ display: 'flex', justifyContent: justify(align) }}>
    <span style={{
      background: 'var(--nl-accent)',
      borderRadius: M.button.radius,
      color: 'var(--nl-accent-text)',
      display: 'inline-block',
      fontSize: M.button.fontSize,
      fontWeight: 700,
      lineHeight: 1.2,
      padding: `${M.button.paddingY}px ${M.button.paddingX}px`,
    }}>
      {label}
    </span>
  </div>
)

/** The columns a layout shows, each taking its share of the row. */
export const ColumnsBlock = ({ columns, layout }: { columns: ReactNode; layout: NewsletterColumnLayout }) => (
  <div
    className="nl-columns"
    style={{ gridTemplateColumns: NEWSLETTER_COLUMN_WIDTHS[layout].map((share) => `${share}fr`).join(' ') }}
  >
    {columns}
  </div>
)

/**
 * A band of colour from one side of the card to the other, its text in the
 * colour that reads on it (`newsletterBandTextColor`, as the sent email).
 */
export const SectionBlock = ({ background, children, textColor }: {
  background: string
  children: ReactNode
  textColor: string
}) => (
  <div className="nl-band" style={{ background, color: textColor, padding: `${M.band.paddingY}px ${M.cardPadding}px` }}>
    {children}
  </div>
)

export const DividerBlock = () => <hr style={{ border: 0, borderTop: '1px solid #d9dce1', margin: 0 }} />

export const SpacerBlock = ({ height }: { height: NewsletterSize }) => <div style={{ height: M.spacer[height] }} />

/** The email's own blocks: the drop zone the card holds, each of its children a block's wrapper. */
const ROWS = '.nl-card > [data-puck-dropzone]'
const ROW = `${ROWS} > *`
const BAND = `${ROWS} > :has(> .nl-agent-block > .nl-band)`

/**
 * The canvas's own stylesheet, inside its frame: the rich text's flow (the
 * same gaps `newsletterRichTextHtml` writes inline), the gap between blocks,
 * the card's rows and bands (the spacing `renderNewsletterHtml` gives them),
 * the columns and their stacking on a phone, and the empty picture frame. The
 * frame is the email and not the admin, so its few greys are an email's and
 * no admin token reaches in.
 */
export const canvasCss = (): string => `
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; }
[data-puck-dropzone] { display: flex; flex-direction: column; gap: ${M.blockGap}px; }
${ROWS} { gap: 0; }
${ROW} { padding: ${M.blockGap}px ${M.cardPadding}px 0; }
${ROWS} > :first-child, ${BAND} + * { padding-top: ${M.cardPadding}px; }
${ROWS} > :last-child, ${ROWS} > :has(+ :has(> .nl-agent-block > .nl-band)) { padding-bottom: ${M.cardPadding}px; }
${BAND} { padding: 0; }
${ROWS} > :first-child > .nl-agent-block > .nl-band {
  border-top-left-radius: ${M.cardRadius}px; border-top-right-radius: ${M.cardRadius}px;
}
${ROWS} > :last-child > .nl-agent-block > .nl-band {
  border-bottom-left-radius: ${M.cardRadius}px; border-bottom-right-radius: ${M.cardRadius}px;
}
.nl-text p, .nl-text ul, .nl-text ol, .nl-text blockquote { margin: 12px 0 0 0; }
.nl-text > :first-child, .nl-text [contenteditable] > :first-child, .nl-text li > p { margin-top: 0; }
.nl-text ul, .nl-text ol { padding: 0 0 0 24px; }
.nl-text li { margin: 0 0 4px 0; }
.nl-text blockquote { padding: 0 0 0 12px; border-left: 3px solid #d1d5db; }
.nl-text a { color: var(--nl-accent); text-decoration: underline; }
.nl-columns { align-items: start; display: grid; gap: ${M.columnGap}px; }
.nl-columns > * { min-width: 0; }
.nl-picture-empty {
  align-items: center; background: #f3f4f6; border: 1px dashed #c4c8cf; border-radius: 4px; color: #6b7280;
  display: flex; font-size: 13px; height: 180px; justify-content: center; text-align: center;
}
.nl-empty { color: #6b7280; font-size: 14px; margin: 0; padding: ${M.cardPadding}px ${M.cardPadding}px 12px; text-align: center; }
@media (max-width: ${M.width + 20}px) {
  ${ROW} { padding-left: ${M.cardPaddingPhone}px; padding-right: ${M.cardPaddingPhone}px; }
  ${ROWS} > :first-child, ${BAND} + * { padding-top: ${M.cardPaddingPhone}px; }
  ${ROWS} > :last-child, ${ROWS} > :has(+ :has(> .nl-agent-block > .nl-band)) { padding-bottom: ${M.cardPaddingPhone}px; }
  ${BAND} { padding: 0; }
  .nl-band { padding-left: ${M.cardPaddingPhone}px !important; padding-right: ${M.cardPaddingPhone}px !important; }
  .nl-columns { grid-template-columns: 1fr !important; gap: ${M.blockGap}px; }
}
`
