import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import {
  NEWSLETTER_COLUMN_WIDTHS,
  newsletterColumnSides,
  type NewsletterAlign,
  type NewsletterBlock,
  type NewsletterEmailDocument,
} from '@nessie/schemas'

import { EMAIL_THUMBNAIL_SIZE } from './EmailThumbnail'

/**
 * An email drawn as its shape alone: a grey frame for each picture, a bar for
 * a heading, lines for text, a band as a band. A layout is picked by how it
 * is arranged, before there is a word or a picture in it, so this is how a
 * layout is shown; a finished email is shown as itself (`EmailThumbnail`).
 * Its greys are the admin's own tokens, since it is a drawing in the admin
 * and not an email.
 */

const SHADE = {
  /** A band, and the logo's box. */
  band: 'var(--overlay-strong)',
  /** Pictures and headings. */
  solid: 'var(--border-strong)',
  /** A line of text: the card's lines, and the band's lighter ones. */
  line: 'var(--sep)',
  lineOnBand: 'var(--main)',
  button: 'var(--tx3)',
} as const

const CARD_PADDING = 8
const GAP = 5
/** The page's margin around the card: above it, and at its sides. */
const PAGE = { side: 14, top: 10 } as const

const place = (align: NewsletterAlign): CSSProperties['alignSelf'] =>
  (align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start')

const bar = (width: string, height: number, background: string, align: NewsletterAlign = 'left'): CSSProperties =>
  ({ alignSelf: place(align), background, borderRadius: 1, flex: 'none', height, width })

const Lines = ({ align, onBand }: { align: NewsletterAlign; onBand: boolean }) => (
  <div style={{ alignItems: place(align), display: 'flex', flexDirection: 'column', gap: 2 }}>
    {['100%', '100%', '62%'].map((width, index) => (
      <div key={index} style={bar(width, 3, onBand ? SHADE.lineOnBand : SHADE.line)} />
    ))}
  </div>
)

const textAlign = (html: string): NewsletterAlign => {
  const found = /text-align:\s*(left|center|right)/i.exec(html)?.[1]
  return found === 'center' || found === 'right' ? found : 'left'
}

const Shape = ({ block, onBand }: { block: NewsletterBlock; onBand: boolean }) => {
  switch (block.type) {
    case 'Logo': return <div style={bar('26%', 10, SHADE.band, block.props.align)} />
    case 'Heading': {
      const large = block.props.level === 'h1'
      return <div style={bar(large ? '62%' : '48%', large ? 6 : 4, SHADE.solid, block.props.align)} />
    }
    case 'Text': return <Lines align={textAlign(block.props.html)} onBand={onBand} />
    case 'Picture': return (
      <div style={{
        ...bar(block.props.width === 'half' ? '50%' : '100%', 0, SHADE.solid, block.props.align),
        aspectRatio: '16 / 9', height: 'auto',
      }} />
    )
    case 'Button': return <div style={bar('32%', 7, SHADE.button, block.props.align)} />
    case 'Divider': return <div style={bar('100%', 1, SHADE.line)} />
    case 'Spacer': return <div style={{ flex: 'none', height: { lg: 12, md: 8, sm: 4 }[block.props.height] }} />
    case 'Columns': {
      const widths = NEWSLETTER_COLUMN_WIDTHS[block.props.layout]
      return (
        <div style={{ display: 'flex', gap: GAP }}>
          {newsletterColumnSides(block.props.layout).map((side, index) => (
            <div
              key={side}
              style={{ display: 'flex', flex: `${widths[index] ?? 0} 1 0`, flexDirection: 'column', gap: 4, minWidth: 0 }}
            >
              {block.props[side].map((child) => <Shape block={child} key={child.props.id} onBand={onBand} />)}
            </div>
          ))}
        </div>
      )
    }
    case 'Section': return (
      <div style={{
        background: SHADE.band, display: 'flex', flexDirection: 'column', gap: GAP,
        margin: `0 -${CARD_PADDING}px`, padding: `7px ${CARD_PADDING}px`,
      }}>
        {block.props.blocks.map((child) => <Shape block={child} key={child.props.id} onBand />)}
      </div>
    )
  }
}

/**
 * The bands and blocks on the white card, on the page behind it. The whole
 * arrangement is shown, drawn smaller when it is taller than the thumbnail:
 * what tells two layouts apart is often at the bottom.
 */
export const EmailWireframe = ({ document }: { document: NewsletterEmailDocument }) => {
  const first = document.content[0]
  const last = document.content.at(-1)
  const card = useRef<HTMLDivElement>(null)
  const room = EMAIL_THUMBNAIL_SIZE.height - PAGE.top
  const [fit, setFit] = useState(1)
  // The card reaches the thumbnail's foot, so its height is the drawing's or that, whichever is more.
  useLayoutEffect(() => {
    const height = card.current?.offsetHeight
    if (height) setFit(Math.min(1, room / height))
  }, [document, room])
  return (
    <div
      aria-hidden="true"
      className="overflow-hidden rounded bg-[color:var(--overlay)]"
      style={{ ...EMAIL_THUMBNAIL_SIZE, padding: `${PAGE.top}px ${PAGE.side}px 0` }}
    >
      <div ref={card} style={{
        background: 'var(--main)', borderRadius: '3px 3px 0 0', display: 'flex', flexDirection: 'column', gap: GAP,
        minHeight: room / fit,
        transform: fit < 1 ? `scale(${fit})` : undefined,
        transformOrigin: 'top center',
        // A band at the card's edge meets it, as it does in the email.
        paddingBottom: last?.type === 'Section' ? 0 : CARD_PADDING,
        paddingInline: CARD_PADDING,
        paddingTop: first?.type === 'Section' ? 0 : CARD_PADDING,
      }}>
        {document.content.map((block) => <Shape block={block} key={block.props.id} onBand={false} />)}
      </div>
    </div>
  )
}
