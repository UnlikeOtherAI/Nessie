import type { PointerEvent as ReactPointerEvent, RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { locationText } from '../../../lib/collaboration-presence/location-text'
import type { Participant } from '../../../hooks/useCollaborationPresence'
import { Popover } from '../../overlays/Popover'
import { ParticipantAvatar } from './ParticipantAvatar'

/**
 * The card a tile opens: who, what kind, where, how many tabs or runs, whom an
 * agent acts for, and the one action. The same card lists everybody when the
 * `+N` chip opens it, so there is one popover and no roster panel.
 */
export const PresenceParticipantPopover = ({
  anchorRef,
  onClose,
  onGoTo,
  onPointerEnter,
  onPointerLeave,
  open,
  participants,
}: {
  anchorRef: RefObject<HTMLElement | null>
  onClose: () => void
  onGoTo: (participant: Participant) => void
  onPointerEnter?: (event: ReactPointerEvent<HTMLDivElement>) => void
  onPointerLeave?: (event: ReactPointerEvent<HTMLDivElement>) => void
  open: boolean
  participants: Participant[]
}) => {
  const { t } = useTranslation('presence')
  return (
    <Popover
      anchorRef={anchorRef}
      className="w-72 max-w-[calc(100vw-2rem)] overflow-auto rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-2 shadow-lg"
      label={t('strip.label')}
      onClose={onClose}
      open={open}
      placement="bottom-end"
    >
      <div data-testid="collab-presence-popover" onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}>
        {participants.map((participant) => {
          const where = locationText(participant.location, t)
          return (
            <div className="flex items-start gap-3 px-1 py-2" data-testid="collab-presence-participant" key={participant.key}>
              <ParticipantAvatar muted={participant.idle} participant={participant} size={28} />
              <div className="min-w-0 flex-1 text-sm">
                <div className="truncate font-medium text-[color:var(--tx)]">
                  {participant.name}
                  <span className="font-normal text-[color:var(--tx3)]">
                    {` · ${t(participant.isAgent ? 'participant.agent' : 'participant.person')}`}
                  </span>
                </div>
                <div className="text-[color:var(--tx2)]" data-testid="collab-presence-location">{where}</div>
                {participant.clients.length > 1 ? (
                  <div className="text-xs text-[color:var(--tx3)]">
                    {t(participant.isAgent ? 'participant.runs' : 'participant.tabs', { count: participant.clients.length })}
                  </div>
                ) : null}
                {participant.actingForName ? (
                  <div className="text-xs text-[color:var(--tx3)]">
                    {t('participant.actingFor', { name: participant.actingForName })}
                  </div>
                ) : null}
                <button
                  className="admin-button admin-button-secondary admin-button-compact mt-2"
                  onClick={() => { onGoTo(participant); onClose() }}
                  type="button"
                >
                  {t('strip.goTo', { name: participant.name })}
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </Popover>
  )
}
