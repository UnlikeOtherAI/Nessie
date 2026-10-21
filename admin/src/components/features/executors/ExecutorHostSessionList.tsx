import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'

import type { ReactNode } from 'react'
import { useExecutorHostSessions } from '../../../facades/executors/session-sharing'
import { sessionStatusSentence } from '../../../lib/status-sentences'
import { QueryState } from '../../shared/QueryState'
import { PageBody, PageFooter } from '../../shared/PageBody'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { DataTable } from '../../shared/DataTable'
import { EXECUTOR_CODING_AGENT_LABELS } from './executor-presentation'

/** One paged, entitled session index reused in both owning screen hosts. */
export const ExecutorHostSessionList = ({ children, executorId }: { children?: ReactNode; executorId?: string }) => {
  const { t } = useTranslation('executors')
  const navigate = useOpenRoute()
  const list = useExecutorHostSessions(executorId)
  return <div className="flex min-h-0 flex-1 flex-col">
    <PageBody className="gap-6">
      {children}
      <QueryState query={list.query} loadingLabel={t('sessions.loading')} errorLabel={t('sessions.error')}>
        {() => <DataTable
          columns={[
            { key: 'title', header: t('sessions.title'), render: (session) => <span className="block min-w-0">
              <span className="block truncate font-medium" title={session.title}>{session.title}</span>
              <span className="block truncate text-sm text-[color:var(--tx3)]">{[
                executorId ? null : session.executorLabel, EXECUTOR_CODING_AGENT_LABELS[session.agent],
                session.shared ? t('sessions.shared') : t('sessions.yours'),
              ].filter(Boolean).join(' · ')}</span>
              <span className="block text-sm text-[color:var(--tx2)] sm:hidden">
                {sessionStatusSentence(session.status).label}
              </span>
            </span> },
            { key: 'status', secondary: true, width: '8rem', header: t('sessions.status'), render: (session) => sessionStatusSentence(session.status).label },
          ]}
          empty={<p>{t(executorId ? 'sessions.computerEmpty' : 'sessions.empty')}</p>}
          expandable={false}
          label={t('sessions.list')}
          layout="fixed"
          onRowClick={(session) => void navigate(`/admin/computers/${session.executorId}/sessions/${session.sessionId}`)}
          rowActionLabel={(session) => t('sessions.open', { title: session.title })}
          rowKey={(session) => session.executorId + session.sessionId}
          rows={list.items}
        />}
      </QueryState>
    </PageBody>
    <PageFooter><PaginationFooter canNext={list.canNext} canPrevious={list.canPrevious}
      label={list.label} onPageChange={list.onPageChange} onPageSizeChange={list.onPageSizeChange}
      page={list.page} pageCount={list.pageCount} pageSize={list.pageSize} /></PageFooter>
  </div>
}
