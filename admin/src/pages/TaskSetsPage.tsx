import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TaskSetRecord } from '@nessie/schemas'
import { usePagedList } from '../facades/pagination/usePagedList'
import { taskSetKeys } from '../facades/task-sets/keys'
import { taskSetCreatePath, taskSetPath } from '../navigation/task-sets'
import { DataTable } from '../components/shared/DataTable'
import { PageBody } from '../components/shared/PageBody'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import type { SettingsTabHostProps } from '../components/shared/SettingsPanel'
import {
  TaskSetStatus, taskSetProgress, taskSetTimestamp,
} from '../components/features/task-sets/presentation'

/** Batch jobs — the second tab of Automations. */
export const TaskSetsPage = ({ host }: { host?: SettingsTabHostProps }) => {
  const navigate = useNavigate()
  const rows = usePagedList<TaskSetRecord>({ path: '/api/task-sets', queryKey: taskSetKeys.list })
  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={[{
          id: 'create', label: 'New batch job', primary: true, priority: 100,
          onSelect: () => navigate(taskSetCreatePath()),
        }]}
        eyebrow={host?.eyebrow}
        subtitle="Process ordered work one item at a time, and keep every result."
        tabs={host?.tabs}
        title={host?.title ?? 'Batch jobs'}
      />
      <PageBody>
        <QueryState
          emptyLabel="No batch jobs yet. Create one here, or choose Process with Batch Job in Documents."
          errorLabel="Batch jobs could not be loaded."
          isEmpty={rows.items.length === 0}
          loadingLabel="Loading batch jobs…"
          query={rows.query}
        >
          {() => <>
            <DataTable
              columns={[
                { key: 'name', header: 'Batch job', render: (set) => <div>
                  <div className="font-medium">{set.name}</div>
                  <div className="text-xs text-[color:var(--tx3)]">{set.processor.model}</div>
                </div> },
                { key: 'status', header: t('list.status'), render: (set) => <TaskSetStatus status={set.status} /> },
                { key: 'progress', header: t('list.progress'), render: taskSetProgress },
                { key: 'updated', header: t('list.updated'), render: (set) => taskSetTimestamp(set.statusChangedAt) },
              ]}
              expandable={false}
              label="Batch jobs"
              onRowClick={(set) => navigate(taskSetPath(set.id))}
              rowActionLabel={(set) => t('list.open', { name: set.name })}
              rowKey={(set) => set.id}
              rows={rows.items}
            />
            <PaginationFooter {...rows} />
          </>}
        </QueryState>
      </PageBody>
    </section>
  )
}
