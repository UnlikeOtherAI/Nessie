import { useDevTicket } from '../../../../facades/dev/hooks'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { DevSessionStatePill } from './dev-work-words'
import { DevWriterLineage } from './DevWriterLineage'
import { devTicketPath } from './DevWorkTable'
import { useTranslation } from 'react-i18next'

export function TicketWriters({ taskId, workIds }: { taskId: string; workIds: string[] }) {
  const { data } = useDevTicket(taskId)
  const openRoute = useOpenRoute()
  const { t } = useTranslation('dev')
  if (!data || data.taskId !== taskId) return null
  return data.sessions.filter(s => s.lineage && workIds.includes(s.lineage.workId)).map(session => (
    <button className="grid min-w-0 gap-1 rounded-lg border border-[color:var(--sep)] px-3 py-2 text-left"
      key={session.id} type="button" onClick={() => openRoute(devTicketPath(taskId))}>
      <span className="flex flex-wrap items-center gap-2 text-sm">
        <DevSessionStatePill session={session} t={t} />
        {t(`sessionRole.${session.role}`)} · {session.machine?.label ?? t(`sessionSource.${session.source}`)}
      </span>
      <DevWriterLineage session={session} />
    </button>
  ))
}
