import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { CollaborationPresence, Participant } from '../../../hooks/useCollaborationPresence'
import { useViewport } from '../../../hooks/useViewport'
import { locationText } from '../../../lib/collaboration-presence/location-text'
import { ParticipantAvatar } from './ParticipantAvatar'
import { PresenceParticipantPopover } from './PresenceParticipantPopover'

/**
 * Who else is in this document — presence's *home* (Rule zero), in the screen
 * header's `titleAside` slot of every document and spreadsheet page.
 *
 * Newest first, five tiles then `+N`, each ringed in the participant's colour
 * and dimmed when idle. Hover (pointer) or press (touch, keyboard focus) opens
 * the one card; a pointer press goes to the participant. Nothing is drawn when
 * you are alone, and when the lane is down the tiles stay as last seen until
 * they expire, after which the one line says live updates are paused.
 */

export type PresenceStripProps = {
  presence: Pick<CollaborationPresence, 'goTo' | 'participants' | 'status'>
}

/** Whether the strip would draw anything, so a slot can stay empty when it would not. */
export const hasPresenceToShow = (presence: Pick<CollaborationPresence, 'participants' | 'status'>): boolean =>
  presence.participants.length > 0 || presence.status === 'paused'

const HOVER_OPEN_MS = 120
const HOVER_CLOSE_MS = 200

type Card = { anchor: HTMLElement; participants: Participant[] }

export const PresenceStrip = ({ presence }: PresenceStripProps) => {
  const { t } = useTranslation('presence')
  const { atLeast } = useViewport()
  const phone = !atLeast.sm
  const { goTo, participants, status } = presence
  const [card, setCard] = useState<Card | null>(null)
  const anchorRef = useRef<HTMLElement | null>(null)
  anchorRef.current = card?.anchor ?? null
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clearTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }, [])
  useEffect(() => clearTimer, [clearTimer])

  const open = useCallback((anchor: HTMLElement, shown: Participant[]) => {
    clearTimer()
    setCard({ anchor, participants: shown })
  }, [clearTimer])
  const close = useCallback(() => { clearTimer(); setCard(null) }, [clearTimer])
  const closeLater = useCallback(() => {
    clearTimer()
    timer.current = setTimeout(() => setCard(null), HOVER_CLOSE_MS)
  }, [clearTimer])
  const openLater = useCallback((anchor: HTMLElement, shown: Participant[]) => {
    clearTimer()
    timer.current = setTimeout(() => setCard({ anchor, participants: shown }), HOVER_OPEN_MS)
  }, [clearTimer])

  // A card whose participant has left closes with them.
  useEffect(() => {
    if (!card) return
    const keys = new Set(participants.map((participant) => participant.key))
    if (card.participants.every((participant) => keys.has(participant.key))) return
    setCard(null)
  }, [card, participants])

  if (participants.length === 0) {
    if (status !== 'paused') return null
    return (
      <span className="shrink-0 text-xs text-[color:var(--tx3)]" data-testid="collab-presence-paused" role="status">
        {t('strip.paused')}
      </span>
    )
  }

  const size = phone ? 20 : 22
  const max = phone ? 3 : 5
  const shown = participants.slice(0, max)
  const overflow = participants.length - shown.length

  // Pointer: hover shows the card and a press goes there. Touch (and a phone,
  // whatever the pointer) and keyboard: a press or focus shows the card, and
  // the card's own button goes there.
  const press = (event: ReactPointerEvent<HTMLElement>, shownHere: Participant[], target: Participant | null) => {
    const touch = phone || event.pointerType === 'touch'
    if (touch || !target) {
      if (card?.anchor === event.currentTarget) close()
      else open(event.currentTarget, shownHere)
      return
    }
    close()
    goTo(target)
  }

  return (
    <div
      aria-label={t('strip.label')}
      className="ml-auto flex shrink-0 items-center pl-1"
      data-testid="collab-presence-strip"
      role="group"
    >
      {shown.map((participant, index) => (
        <button
          aria-label={`${participant.name} · ${locationText(participant.location, t)}`}
          className={`inline-flex rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--accent)] ${index > 0 ? '-ml-1.5' : ''}`}
          data-idle={participant.idle ? 'true' : undefined}
          data-participant={participant.key}
          data-testid="collab-presence-tile"
          key={participant.key}
          onBlur={closeLater}
          onFocus={(event) => { if (!phone) open(event.currentTarget, [participant]) }}
          onPointerEnter={(event) => {
            if (phone || event.pointerType === 'touch') return
            openLater(event.currentTarget, [participant])
          }}
          onPointerLeave={(event) => { if (!phone && event.pointerType !== 'touch') closeLater() }}
          onPointerUp={(event) => press(event, [participant], participant)}
          title={t('strip.goTo', { name: participant.name })}
          type="button"
        >
          <ParticipantAvatar muted={participant.idle} participant={participant} ringGap size={size} />
        </button>
      ))}
      {overflow > 0 ? (
        <button
          aria-label={t('strip.moreLabel', { count: overflow })}
          className="ml-1.5 rounded px-1 text-xs text-[color:var(--tx3)] hover:text-[color:var(--tx)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--accent)]"
          data-testid="collab-presence-more"
          onPointerUp={(event) => press(event, participants, null)}
          type="button"
        >
          {t('strip.more', { count: overflow })}
        </button>
      ) : null}
      <PresenceParticipantPopover
        anchorRef={anchorRef}
        onClose={close}
        onGoTo={goTo}
        onPointerEnter={clearTimer}
        onPointerLeave={(event) => { if (event.pointerType !== 'touch') closeLater() }}
        open={card !== null}
        participants={card?.participants ?? []}
      />
    </div>
  )
}
