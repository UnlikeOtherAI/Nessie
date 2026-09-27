import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TicketWorkThreadMessageOutcome } from '@nessie/schemas'

/**
 * The composer of a ticket's work thread (docs/standards/ticket-work.md →
 * "The work thread"). What is written there steers the agent's work, so:
 *
 * - someone who cannot edit the ticket's board gets no composer — the server
 *   refuses them — and this says so before they type, with the door they do
 *   have: the ticket's comments;
 * - a board editor whose message would wake nobody — the work ended, its
 *   trigger is off or does not read thread messages — keeps the composer and
 *   is told that first, in the words the trigger's page uses for the skip.
 */

export type WorkThreadComposer = {
  taskTitle: string
  ticketHref: string
  /** The viewer cannot edit the ticket's board: no composer at all. */
  readOnly: boolean
  /** What a message here would do, when the viewer may write one. */
  messageOutcome: TicketWorkThreadMessageOutcome
}

const TicketLink = ({ taskTitle, ticketHref }: Pick<WorkThreadComposer, 'taskTitle' | 'ticketHref'>) => {
  const { t } = useTranslation('triggers')
  return (
    <Link className="font-semibold text-[color:var(--lnk)] hover:underline" to={ticketHref}>
      {t('ticket.workUi.openTicket', { title: taskTitle })}
    </Link>
  )
}

export const WorkThreadReadOnlyNotice = ({ messageOutcome, readOnly, taskTitle, ticketHref }: WorkThreadComposer) => {
  const { t } = useTranslation('triggers')
  let line: string | null = null
  if (readOnly) line = t('ticket.workUi.readOnlyNotice')
  else {
    switch (messageOutcome) {
      case 'wakes': break
      case 'work_ended': line = t('ticket.workUi.noWake.work_ended'); break
      case 'not_followed': line = t('ticket.workUi.noWake.not_followed'); break
      case 'trigger_disabled': line = t('ticket.workUi.noWake.trigger_disabled'); break
      case 'config_invalid': line = t('ticket.workUi.noWake.config_invalid'); break
    }
  }
  if (!line) return null
  return (
    <div
      className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-[color:var(--bd)] px-4 py-3 text-xs text-[color:var(--tx3)]"
      data-message-outcome={readOnly ? undefined : messageOutcome}
      data-testid={readOnly ? 'work-thread-read-only' : 'work-thread-wakes-nobody'}
      role="status"
    >
      <span>{line}</span>
      <TicketLink taskTitle={taskTitle} ticketHref={ticketHref} />
    </div>
  )
}
