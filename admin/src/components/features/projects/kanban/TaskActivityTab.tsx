import { ActivityGroup } from '../../../shared/activity/ActivityGroup'
import { ticketHistoryFeed, useTicketHistory } from '../../../../facades/tasks/history'

/**
 * A ticket's history, the dialog's Activity tab (docs/standards/history-reads.md).
 * It is read when the tab is opened, so opening a ticket costs no extra read.
 */
export const TaskActivityTab = ({ taskId }: { taskId: string }) => {
  const history = useTicketHistory(taskId)
  return <ActivityGroup feed={ticketHistoryFeed(history)} />
}
