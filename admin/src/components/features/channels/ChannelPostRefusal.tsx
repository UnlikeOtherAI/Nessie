import { useTranslation } from 'react-i18next'
import {
  WorkThreadReadOnlyNotice,
  type WorkThreadComposer,
} from '../ticket-work/WorkThreadReadOnlyNotice'
import type { ChannelRoomControls } from './channel-room-controls'

/**
 * What stands where the composer would, when the viewer may not write here —
 * and why. Two different rules can take the composer away:
 *
 * - **Membership** (`ChannelRoomControls.postRefusal`): the composer is
 *   membership, not management. An organisation admin administering a room
 *   they never joined reads it, changes it in its Details, and cannot speak in
 *   it — decision 2 of the visibility spec. A public room the
 *   viewer has not joined offers Join in the header instead; a protected one
 *   offers neither.
 * - **A ticket's work thread** (docs/standards/ticket-work.md → "The work
 *   thread"): a member of the room who cannot edit the ticket's board reads
 *   the thread and is pointed at the ticket's comments instead. A board
 *   editor keeps the composer, and is told first when a message there would
 *   wake nobody.
 */
export const ChannelPostRefusal = ({
  postRefusal,
  workThread,
}: {
  postRefusal: ChannelRoomControls['postRefusal']
  workThread: WorkThreadComposer | null
}) => {
  const { t } = useTranslation('channels')
  if (postRefusal) {
    return (
      <div
        className="border-t border-[color:var(--bd)] px-4 py-3 text-xs text-[color:var(--tx3)]"
        role="status"
      >
        {postRefusal === 'read-only'
          ? 'This channel is read-only. Only administrators can post.'
          : postRefusal === 'join-to-post'
          ? 'Join this channel to send messages.'
          : 'You are not a member of this channel, so you cannot send messages in it.'}
      </div>
    )
  }
  return workThread ? <WorkThreadReadOnlyNotice {...workThread} /> : null
}
