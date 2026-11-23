import type { CSSProperties, ReactNode } from 'react'
import {
  NEWSLETTER_COLUMN_WIDTHS,
  NEWSLETTER_EMAIL_METRICS as M,
  newsletterColumnSides,
  newsletterSectionSpace,
  newsletterSurfaceTextColor,
  type NewsletterBlock,
  type NewsletterColumnSide,
} from '@nessie/schemas'

import { PlaceProvider, placeInside, useEmailStyle, usePlace } from './canvas-place'

/**
 * The blocks that hold others, as the canvas draws them: each sets the place
 * its blocks sit in (`PlaceProvider`), with the room, colour and flushness the
 * sent email gives them (`renderBlock`'s Section, Card and Columns).
 */

type PropsOf<Type extends NewsletterBlock['type']> = Extract<NewsletterBlock, { type: Type }>['props']

/** A box's border and a band's: the renderer's `BOX_BORDER`. */
const BOX_BORDER = 2

/**
 * A band of colour from one side of the card to the other (`nl-wide`), or a
 * box inside the card's margins with corners and an optional border.
 */
export const SectionBlock = ({ background, border, children, padding, shape }:
  Pick<PropsOf<'Section'>, 'background' | 'border' | 'padding' | 'shape'> & { children: ReactNode }) => {
  const style = useEmailStyle()
  const outer = usePlace()
  const space = newsletterSectionSpace({ padding, shape })
  const inside = placeInside({
    background, flush: space.paddingX === 0, outer, style,
    room: space.box ? outer.room - space.paddingX * 2 - (border ? BOX_BORDER * 2 : 0) : M.width - space.paddingX * 2,
  })
  const held = <PlaceProvider value={inside}>{children}</PlaceProvider>
  const fill: CSSProperties = {
    background, color: newsletterSurfaceTextColor(style, background), padding: `${space.paddingY}px ${space.paddingX}px`,
  }
  if (!space.box) {
    // `nl-row` is the sent email's own phone rule for a band with margins.
    return <div className={`nl-band nl-wide${space.paddingX > 0 ? ' nl-row' : ''}`} style={fill}>{held}</div>
  }
  return (
    <div className={space.paddingX > 0 ? 'nl-box' : undefined} style={{
      ...fill, border: border ? `${BOX_BORDER}px solid ${border}` : undefined, borderRadius: M.box.radius,
    }}>
      {held}
    </div>
  )
}

/** A card of its own colour, outline and corners, wherever a single block may go. */
export const CardBlock = ({ background, border, children, padding, radius }:
  Omit<PropsOf<'Card'>, 'blocks' | 'id'> & { children: ReactNode }) => {
  const style = useEmailStyle()
  const outer = usePlace()
  const space = M.card.padding[padding ?? 'md']
  const inside = placeInside({
    background, flush: space === 0, outer, room: outer.room - space * 2 - (border ? 2 : 0), style,
  })
  return (
    <div style={{
      background, border: border ? `1px solid ${border}` : undefined, borderRadius: M.card.radius[radius ?? 'md'],
      color: background ? inside.text : undefined, padding: space,
    }}>
      <PlaceProvider value={inside}>{children}</PlaceProvider>
    </div>
  )
}

const ALIGN_ITEMS = { bottom: 'end', middle: 'center', top: 'start' } as const

/**
 * The columns a layout shows, each its share of the row. Flipped, they run
 * right to left on a desktop and as written on a phone; with a colour or an
 * outline each is a card. What a phone does is the class the canvas
 * stylesheet reads (`nl-columns-<phone>`).
 */
export const ColumnsBlock = ({ cellBackground, cellBorder, columns, flip, layout, phone, valign }:
  Pick<PropsOf<'Columns'>, 'cellBackground' | 'cellBorder' | 'flip' | 'layout' | 'phone' | 'valign'> & {
    columns: Partial<Record<NewsletterColumnSide, ReactNode>>
  }) => {
  const style = useEmailStyle()
  const outer = usePlace()
  const sides = newsletterColumnSides(layout)
  const widths = NEWSLETTER_COLUMN_WIDTHS[layout]
  const card = Boolean(cellBackground || cellBorder)
  const inset = card ? M.cell.padding * 2 + (cellBorder ? 2 : 0) : 0
  const room = outer.room - M.columnGap * (sides.length - 1)
  return (
    <div
      className={`nl-columns nl-columns-${phone ?? 'stack'}${flip ? ' nl-columns-flip' : ''}`}
      style={{
        alignItems: ALIGN_ITEMS[valign ?? 'top'],
        gridTemplateColumns: widths.map((share) => `${share}fr`).join(' '),
      }}
    >
      {sides.map((side, index) => (
        <div key={side} style={card ? {
          background: cellBackground, border: cellBorder ? `1px solid ${cellBorder}` : undefined,
          borderRadius: M.cell.radius,
          color: cellBackground ? newsletterSurfaceTextColor(style, cellBackground) : undefined,
          padding: M.cell.padding,
        } : undefined}>
          <PlaceProvider value={placeInside({
            background: cellBackground, flush: false, outer, room: room * (widths[index] ?? 0) / 100 - inset, style,
          })}>
            {columns[side]}
          </PlaceProvider>
        </div>
      ))}
    </div>
  )
}
