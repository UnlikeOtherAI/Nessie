import { useTranslation } from 'react-i18next'
import { useTeamInterface } from '../../../../facades/team/interface'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { devTicketPath } from '../../dev/work/DevWorkTable'
import { ActivityGroup } from '../../../shared/activity/ActivityGroup'
import { ticketHistoryFeed, useTicketHistory } from '../../../../facades/tasks/history'

/**
 * A ticket's history, the dialog's Activity tab (docs/standards/history-reads.md).
 * It is read when the tab is opened, so opening a ticket costs no extra read.
 */
export const TaskActivityTab = ({ taskId, onLeave }: { taskId: string; onLeave: () => void }) => {
  const { t } = useTranslation('projects')
  const teamInterface = useTeamInterface()
  const openRoute = useOpenRoute()
  const history = useTicketHistory(taskId)
  const feed = ticketHistoryFeed(history)
  const hasFeedback = feed.entries.some(entry => entry.kind.startsWith('repository_feedback'))
  return <>
    {hasFeedback && teamInterface !== 'family' ? (
      <button className="admin-button admin-button-secondary min-h-11" type="button"
        onClick={() => { onLeave(); openRoute(devTicketPath(taskId)) }}>
        {t('taskDialog.openInDev')}
      </button>
    ) : null}
    <ActivityGroup feed={feed} />
  </>
}
