import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  CommsActivityHistorySchema, type CommsActivityHistory, type CommsActivityThread,
} from '@nessie/schemas'
import { DataTable } from '../../components/shared/DataTable'
import { PageBody, PageFooter } from '../../components/shared/PageBody'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { customerCommsKeys } from '../../facades/comms/keys'
import { usePagedList } from '../../facades/pagination/usePagedList'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'

/** One account's retained, reviewable agent updates; internal prompts are never history rows. */
export const CommsActivityHistoryPage = ({ id }: { id: string }) => {
  const { t, i18n } = useTranslation('comms')
  const navigation = usePhoneNavigation()
  const location = useLocation()
  const navigate = useOpenRoute()
  const rows = usePagedList<CommsActivityThread, CommsActivityHistory>({
    preferenceKey: 'clients-activity-history', scope: id, schema: CommsActivityHistorySchema,
    path: `/api/v1/comms/endpoints/${encodeURIComponent(id)}/activity/threads`,
    queryKey: customerCommsKeys.accountActivityHistory(id), items: (data) => data.threads,
    refetchInterval: 15_000,
  })
  const date = (value: string) => new Intl.DateTimeFormat(i18n.resolvedLanguage, {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(new Date(value))
  return <section className="flex h-full min-h-0 min-w-0 flex-col">
    <ScreenHeader title={t('agentLine.activity')} onBack={() => navigation?.performBack()} />
    <PageBody>
      {rows.query.data?.data.label ? <p>{rows.query.data.data.label}</p> : null}
      <QueryState query={rows.query} loadingLabel={t('agents.loading')} errorLabel={t('agents.error')}>
        {() => <DataTable expandable={false} label={t('agentLine.activity')}
          columns={[
            { key: 'work', header: t('activityHistory.work'), render: (row) => <div>
              <p className="font-medium">{row.title ?? t('agentLine.activity')}</p>
              <p className="text-sm text-[color:var(--tx2)]">
                {row.lastUpdateAt ? t('activityHistory.updated', { date: date(row.lastUpdateAt) })
                  : t('activityHistory.noUpdates')}
              </p>
              <p className="text-xs text-[color:var(--tx3)] sm:hidden">{date(row.createdAt)}</p>
            </div> },
            { key: 'started', header: t('activityHistory.started'), secondary: true,
              render: (row) => date(row.createdAt) },
          ]}
          empty={t('activityHistory.noUpdates')} rowKey={(row) => row.id} rows={rows.items}
          onRowClick={(row) => navigate({
            pathname: `/comms/accounts/${encodeURIComponent(id)}/activity/threads/${row.id}`,
            search: location.search,
          })}
          rowActionLabel={(row) => t('activityHistory.open', { title: row.title ?? t('agentLine.activity') })} />}
      </QueryState>
    </PageBody>
    <PageFooter><PaginationFooter {...rows} /></PageFooter>
  </section>
}
