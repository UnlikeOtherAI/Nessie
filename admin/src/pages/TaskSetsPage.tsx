import { useOpenRoute } from '../navigation/useOpenRoute'

import { useTranslation } from 'react-i18next'
import type { TaskSetRecord } from '@nessie/schemas'
import { usePagedList } from '../facades/pagination/usePagedList'
import { taskSetKeys } from '../facades/task-sets/keys'
import { taskSetCreatePath, taskSetPath } from '../navigation/task-sets'
import { DataTable } from '../components/shared/DataTable'
import { PageBody, PageFooter } from '../components/shared/PageBody'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import type { SettingsTabHostProps } from '../components/shared/SettingsPanel'
import {
  TaskSetStatus, taskSetProgress, taskSetTimestamp,
} from '../components/features/task-sets/presentation'

/** Batch jobs — the second tab of Automations. */
export const TaskSetsPage = ({ host }: { host?: SettingsTabHostProps }) => {
  const { t } = useTranslation('taskSets')
  const { t: commonT } = useTranslation('common')
  const navigate = useOpenRoute()
  const rows = usePagedList<TaskSetRecord>({
    preferenceKey: 'task-sets', labelMode: 'page', path: '/api/task-sets', queryKey: taskSetKeys.list })
  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={[{
          id: 'create', label: t('list.new'), primary: true, priority: 100,
          onSelect: () => navigate(taskSetCreatePath()),
        }]}
        eyebrow={host?.eyebrow}
        subtitle={t('list.subtitle')}
        tabs={host?.tabs}
        title={host?.title ?? t('list.title')}
      />
      <PageBody>
        <QueryState
          emptyLabel={rows.canNext || rows.canPrevious ? commonT('pagination.onPage', { count: 0 }) : t('list.empty')}
          errorLabel={t('list.loadError')}
          isEmpty={rows.items.length === 0}
          loadingLabel={t('list.loading')}
          query={rows.query}
        >
          {() => <>
            <DataTable
              columns={[
                { key: 'name', header: t('list.name'), render: (set) => <div>
                  <div className="font-medium">{set.name}</div>
                  <div className="text-xs text-[color:var(--tx3)]">{set.processor.model}</div>
                </div> },
                { key: 'status', header: t('list.status'), render: (set) => <TaskSetStatus status={set.status} /> },
                { key: 'progress', header: t('list.progress'), render: taskSetProgress },
                { key: 'updated', header: t('list.updated'), render: (set) => taskSetTimestamp(set.statusChangedAt) },
              ]}
              expandable={false}
              label={t('list.tableLabel')}
              onRowClick={(set) => navigate(taskSetPath(set.id))}
              rowActionLabel={(set) => t('list.open', { name: set.name })}
              rowKey={(set) => set.id}
              rows={rows.items}
            />

          </>}
        </QueryState>
      </PageBody>
      <PageFooter><PaginationFooter {...rows} /></PageFooter>
    </section>
  )
}
