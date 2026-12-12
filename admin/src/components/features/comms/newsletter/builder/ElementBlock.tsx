import { useMemo, useRef, type MouseEvent } from 'react'
import {
  NEWSLETTER_EMAIL_METRICS as M,
  NewsletterBlockSchema,
  renderNewsletterBlockHtml,
  type NewsletterBlock,
} from '@nessie/schemas'

import { useEmailStyle, usePlace, type CanvasContext } from './canvas-place'

/** A link on the canvas is something to edit, not somewhere to go. */
const stay = (event: MouseEvent) => {
  if ((event.target as Element | null)?.closest?.('a')) event.preventDefault()
}

/**
 * A block drawn by the sent email's own renderer (`renderNewsletterBlockHtml`):
 * Social and every element. There is no second drawing of any of them, so the
 * canvas is what will arrive, on the colour of the place it sits in. A Hero in
 * the email itself runs from edge to edge (`nl-wide`), as in the email.
 *
 * Only a block the contract accepts is drawn: while a setting is half typed —
 * a link that is not one yet — the last whole drawing stays.
 */
export const ElementBlock = ({ block, context }: { block: NewsletterBlock; context: CanvasContext }) => {
  const style = useEmailStyle()
  const place = usePlace()
  const last = useRef('')
  const wide = place.root && block.type === 'Hero'
  const html = useMemo(() => {
    const parsed = NewsletterBlockSchema.safeParse(block)
    if (!parsed.success) return last.current
    return renderNewsletterBlockHtml(parsed.data, {
      available: wide ? M.width : place.room,
      context: context.render,
      flush: wide || place.flush,
      style,
      surface: place.surface,
    })
  }, [block, context.render, place.flush, place.room, place.surface, style, wide])
  last.current = html
  return (
    <div
      className={wide ? 'nl-wide nl-element' : 'nl-element'}
      dangerouslySetInnerHTML={{ __html: html }}
      onClickCapture={stay}
    />
  )
}
