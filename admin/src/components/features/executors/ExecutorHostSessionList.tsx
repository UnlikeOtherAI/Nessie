import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useExecutorHostSessions } from '../../../facades/executors/session-sharing'
import { sessionStatusSentence } from '../../../lib/status-sentences'
import { QueryState } from '../../shared/QueryState'
import { EXECUTOR_CODING_AGENT_LABELS } from './executor-presentation'

/**
 * The same entitled list in Computers › Sessions and one computer's Sessions
 * tab; on a computer's own page each row leaves out the machine it is on.
 */
export const ExecutorHostSessionList = ({ executorId }: { executorId?: string }) => {
  const { t } = useTranslation('executors')
  const query = useExecutorHostSessions(executorId)
  return <QueryState query={query} loadingLabel={t('sessions.loading')} errorLabel={t('sessions.error')}>
    {() => query.data?.length ? <ul className="grid divide-y divide-[color:var(--sep)]" aria-label={t('sessions.list')}>
      {query.data.map((session) => <li key={session.executorId + session.sessionId}>
        <Link className="flex items-center justify-between gap-3 py-3"
          to={`/admin/computers/${session.executorId}/sessions/${session.sessionId}`}>
          <span><span className="font-medium">{session.title}</span>
            <span className="block text-sm text-[color:var(--tx3)]">
              {[
                executorId ? null : session.executorLabel,
                EXECUTOR_CODING_AGENT_LABELS[session.agent],
                session.shared ? t('sessions.shared') : t('sessions.yours'),
              ].filter(Boolean).join(' · ')}
            </span>
          </span>
          <span className="text-sm text-[color:var(--tx2)]">{sessionStatusSentence(session.status).label}</span>
        </Link>
      </li>)}
    </ul> : <p className="text-sm text-[color:var(--tx2)]">
      {executorId
        ? t('sessions.computerEmpty')
        : t('sessions.empty')}
    </p>}
  </QueryState>
}
