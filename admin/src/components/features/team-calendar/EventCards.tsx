import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type MouseEvent,
  type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

import { Popover } from '../../overlays/Popover'
import { EventCard, type EventCardModel } from './EventCard'

/** One event a card can be shown for: what it says, the meeting it is (if on several rows), and its own page. */
export type CardTarget = {
  model: EventCardModel
  /** The same on every row's block of one meeting: they are outlined together. */
  meeting?: string
  /** Present for an event kept in Nessie: everything it is linked to, and changing it, are on its page. */
  onOpen?: () => void
}

const HOVER_DELAY_MS = 140
const GAP = 6
const EDGE = 8

/**
 * The cards of the events on the page: one hover card under the pointer or
 * the keyboard, and one details popup for the event that was pressed. Both
 * are the same card; hovering shows the short form, pressing the full one.
 */
export const useEventCards = () => {
  const [hover, setHover] = useState<{ target: CardTarget; rect: DOMRect } | null>(null)
  const [open, setOpen] = useState<CardTarget | null>(null)
  const anchorRef = useRef<HTMLElement | null>(null)
  const timer = useRef<number | null>(null)
  const wait = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }, [])
  const hide = useCallback(() => { wait(); setHover(null) }, [wait])
  useEffect(() => wait, [wait])
  // A card hangs from where its event was; once the page moves, it would point at nothing.
  useEffect(() => {
    if (!hover) return undefined
    window.addEventListener('scroll', hide, true)
    return () => window.removeEventListener('scroll', hide, true)
  }, [hide, hover])

  /** What a block (a button) spreads to show its card on hover and focus, and its details on press. */
  const handlers = (target: () => CardTarget) => ({
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      // A finger has no hover: touching opens the details instead.
      if (event.pointerType !== 'mouse') return
      const element = event.currentTarget
      wait()
      timer.current = window.setTimeout(() => {
        if (element.isConnected) setHover({ target: target(), rect: element.getBoundingClientRect() })
      }, HOVER_DELAY_MS)
    },
    onPointerLeave: hide,
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (event.currentTarget.matches(':focus-visible')) {
        setHover({ target: target(), rect: event.currentTarget.getBoundingClientRect() })
      }
    },
    onBlur: hide,
    onClick: (event: MouseEvent<HTMLElement>) => {
      hide()
      anchorRef.current = event.currentTarget
      setOpen(target())
    },
  })
  const linked = open?.meeting ?? hover?.target.meeting ?? null
  return { handlers, hover, open, close: () => setOpen(null), anchorRef, linked }
}
export type EventCards = ReturnType<typeof useEventCards>

/** The hover card, placed under its event, or above it where there is no room below. */
const HoverCard = ({ hover }: { hover: NonNullable<EventCards['hover']> }) => {
  const card = useRef<HTMLDivElement | null>(null)
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null)
  useLayoutEffect(() => {
    const element = card.current
    if (!element) return
    const { width, height } = element.getBoundingClientRect()
    // Where the card may sit: the page's own box, measured for placing it, not for deciding a layout.
    const page = document.documentElement
    const below = hover.rect.bottom + GAP
    const top = below + height > page.clientHeight - EDGE ? Math.max(EDGE, hover.rect.top - GAP - height) : below
    const left = Math.min(Math.max(EDGE, hover.rect.left), Math.max(EDGE, page.clientWidth - width - EDGE))
    setPlace({ top, left })
  }, [hover])
  return createPortal(
    <div
      className="tcal-hover"
      ref={card}
      role="tooltip"
      style={place ? { top: place.top, left: place.left } : { top: 0, left: 0, visibility: 'hidden' }}
    >
      <EventCard model={hover.target.model} />
    </div>,
    document.body,
  )
}

/** Draws the cards: the hover card while one is due, and the details popup with the way to the event's own page. */
export const EventCardLayer = ({ cards }: { cards: EventCards }) => {
  const { t } = useTranslation('teamCalendar')
  const { open } = cards
  return (
    <>
      {cards.hover && !open ? <HoverCard hover={cards.hover} /> : null}
      <Popover
        anchorRef={cards.anchorRef}
        className="tcal-details rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-lg"
        label={open?.model.title ?? t('busy')}
        onClose={cards.close}
        open={open !== null}
        placement="bottom-start"
      >
        {open ? (
          <div className="tcal-details-body">
            <EventCard full model={open.model} />
            {open.onOpen ? (
              <button className="admin-button tcal-details-edit" type="button"
                onClick={() => { const go = open.onOpen; cards.close(); go?.() }}>
                {t('nessie.event.open')}
              </button>
            ) : null}
          </div>
        ) : null}
      </Popover>
    </>
  )
}
