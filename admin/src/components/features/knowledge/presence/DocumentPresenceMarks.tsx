import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CollabLocation } from '../../../../lib/collaboration-presence/contract'
import { headingIndexFor, sectionBounds } from '../../../../lib/collaboration-presence/document-anchor'
import { locationText } from '../../../../lib/collaboration-presence/location-text'
import type { CollaborationPresence, Participant } from '../../../../hooks/useCollaborationPresence'
import { readHeadings } from './document-headings'
import './presence-marks.css'

/**
 * Everybody else, drawn beside the document: a 3 px bar in the left gutter
 * running the length of the section somebody is in, in their colour, with
 * their name on hover. The strip above is presence's home; this is the
 * in-context doorway that answers "which part are they in" while scrolling,
 * before you get there.
 *
 * A participant with no section anchor draws no bar, and one whose heading
 * this copy of the body does not have (they are on a newer save) draws none
 * and keeps their tile. Pressing a tile in the strip scrolls the section into
 * view and flashes its bar once. Pointer events stay off everything but the
 * bar itself, so the layer never gets between a person and the text.
 */

type Placed = {
  key: string
  color: string
  isAgent: boolean
  label: string
  top: number
  height: number
  left: number
}

const FLASH_MS = 300
/** The bar sits this far left of the heading's text edge. */
const GUTTER_OFFSET = 14

export const DocumentPresenceMarks = ({ container, participants, registerScrollTo }: {
  container: HTMLElement | null
  participants: Participant[]
  registerScrollTo: CollaborationPresence['registerScrollTo']
}) => {
  const { t } = useTranslation('presence')
  const [placed, setPlaced] = useState<Placed[]>([])
  const [flash, setFlash] = useState<string | null>(null)
  const latest = useRef(participants)
  latest.current = participants

  const key = participants
    .map((participant) => [participant.key, participant.color, participant.name, participant.location.mode,
      JSON.stringify(participant.location.anchor)].join(':'))
    .join('|')

  useEffect(() => {
    if (!container) { setPlaced([]); return undefined }
    const measure = (): void => {
      const headings = readHeadings(container)
      const origin = container.getBoundingClientRect()
      const next: Placed[] = []
      for (const participant of latest.current) {
        const { anchor } = participant.location
        if (!anchor || anchor.kind !== 'section') continue
        const index = headingIndexFor(headings, anchor)
        const bounds = sectionBounds(headings, index, origin.height)
        const heading = headings[index]
        if (!bounds || !heading) continue
        next.push({
          key: participant.key,
          color: participant.color,
          isAgent: participant.isAgent,
          label: t('mark.label', { name: participant.name, location: locationText(participant.location, t) }),
          top: bounds.top,
          height: Math.max(bounds.bottom - bounds.top, heading.bottom - heading.top),
          // In the gutter, left of the text edge: the reader and the editor
          // both pad their body, so a negative offset lands inside the pane.
          left: heading.element.getBoundingClientRect().left - origin.left - GUTTER_OFFSET,
        })
      }
      setPlaced(next)
    }
    let frame: number | null = null
    const schedule = (): void => {
      if (frame !== null) return
      frame = requestAnimationFrame(() => { frame = null; measure() })
    }
    measure()
    const observer = new ResizeObserver(schedule)
    observer.observe(container)
    const mutations = new MutationObserver(schedule)
    mutations.observe(container, { childList: true, subtree: true, characterData: true })
    window.addEventListener('resize', schedule)
    return () => {
      if (frame !== null) cancelAnimationFrame(frame)
      observer.disconnect()
      mutations.disconnect()
      window.removeEventListener('resize', schedule)
    }
    // `participants` is read through `latest`; `key` is its drawn content.
  }, [container, key, t])

  // The strip's "Go to": scroll the section into view and flash its bar.
  useEffect(() => {
    if (!container) return undefined
    return registerScrollTo((location: CollabLocation) => {
      const { anchor } = location
      if (!anchor || anchor.kind !== 'section') {
        container.scrollIntoView({ behavior: 'smooth', block: 'start' })
        return
      }
      const headings = readHeadings(container)
      const heading = headings[headingIndexFor(headings, anchor)]
      if (!heading) return
      heading.element.scrollIntoView({ behavior: 'smooth', block: 'start' })
      const who = latest.current.find((participant) =>
        participant.location.anchor?.kind === 'section'
        && participant.location.anchor.headingText === anchor.headingText
        && participant.location.anchor.ordinal === anchor.ordinal)
      if (!who) return
      setFlash(who.key)
      setTimeout(() => setFlash((current) => (current === who.key ? null : current)), FLASH_MS)
    })
  }, [container, registerScrollTo])

  if (placed.length === 0) return null

  return (
    <div className="pointer-events-none absolute inset-0 overflow-visible" data-testid="collab-presence-marks">
      {placed.map((mark) => (
        <div
          className="collab-presence-mark group pointer-events-auto absolute"
          data-flash={flash === mark.key ? 'true' : undefined}
          data-participant={mark.key}
          data-testid="collab-presence-mark"
          key={mark.key}
          style={{ height: mark.height, left: mark.left - 4, top: mark.top, width: 12 }}
          title={mark.label}
        >
          <span
            aria-hidden="true"
            className="collab-presence-mark-bar absolute inset-y-0 left-1 w-[3px] rounded-full"
            style={{ backgroundColor: mark.color }}
          />
          <span
            aria-hidden="true"
            className="collab-presence-mark-flag pointer-events-none absolute left-4 top-0 hidden max-w-[12rem] truncate rounded-sm px-1.5 text-[10px] font-medium leading-4 text-[color:var(--on-accent)] group-hover:block"
            style={{ backgroundColor: mark.color }}
          >
            {mark.isAgent ? '⌬ ' : ''}{mark.label}
          </span>
        </div>
      ))}
    </div>
  )
}
