import { useTranslation } from 'react-i18next'

import { usePresentedTask } from '../../../../facades/tasks/hooks'
import { statusLabel } from './kanban-config'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'

/**
 * On a ticket created from a Clients conversation
 * (docs/standards/clients-conversation-tickets.md): where it came from, with
 * Open only for a reader who may read that conversation.
 */
export const TaskClientConversationLine = ({ taskId }: { taskId: string }) => {
  const { t } = useTranslation('projects')
  const navigate = useOpenRoute()
  const { t: comms } = useTranslation('comms')
  const detail = usePresentedTask(taskId)
  if (detail.isError || detail.isFetching) return null
  const task = detail.data
  const source = task?.clientConversation
  const support = task?.supportSources
  if (task && support) return <div className="grid gap-1.5 text-xs text-[color:var(--tx3)]">
    <div className="flex flex-wrap items-center gap-1.5">
      <span>{statusLabel(task.status, t)}</span>
      <span className="rounded-full bg-[color:var(--bg2)] px-2 py-0.5"
        title={comms(`triage.${support.triage}Help`)}>{comms(`triage.${support.triage}`)}</span>
    </div>
    {support.sources.map(row => <p key={row.conversationId} className="flex flex-wrap items-center gap-1.5">
      <span className="min-w-0 truncate">{row.channel}</span>
      <button type="button" className="text-[color:var(--lnk)] hover:underline"
        onClick={() => void navigate('/comms/conversations/' + encodeURIComponent(row.conversationId))}>
        {t('taskDialog.openConversation')}
      </button>
      {row.summaries?.map((summary, index) =>
        <span key={index} className="basis-full whitespace-pre-wrap break-words">{summary}</span>)}
    </p>)}
    {support.restricted > 0 && <span>{comms('triage.restricted', { count: support.restricted })}</span>}
  </div>
  if (!source) return null
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-xs text-[color:var(--tx3)]">
      <span>{t('taskDialog.fromConversation')}</span>
      {source.readable ? (
        <button
          className="text-[color:var(--lnk)] hover:underline"
          onClick={() => void navigate(`/comms/conversations/${encodeURIComponent(source.conversationId)}`)}
          type="button"
        >
          {t('taskDialog.openConversation')}
        </button>
      ) : null}
    </p>
  )
}
