import { useId, useState } from 'react'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useOverlayLayerCovered } from '../../../../navigation/overlay-layer'
import { useTranslation } from 'react-i18next'
import type { GitHubCiConnection } from '@nessie/schemas'
import { useGitHubCiReport } from '../../../../facades/github-ci/hooks'
import { formatRelativeTime } from '../../../../i18n/formatters'
import { Icon } from '../../../primitives/icons'
import { DataTable } from '../../../shared/DataTable'
import { EmptyState } from '../../../shared/EmptyState'
import { QueryState } from '../../../shared/QueryState'
import { CiRepositoryPicker } from './CiRepositoryPicker'
import { sortCiPullRequests, type CiPreferences } from './ci-preferences'
import { useCiPreferences } from './useCiPreferences'

export const CiConnectedPanel = ({ connection }: { connection: GitHubCiConnection }) => {
  const { t, i18n } = useTranslation('dev')
  const openRoute = useOpenRoute()
  const settingsId = useId()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const preferences = useCiPreferences(connection.preferenceScope)
  const { value, update } = preferences
  const [pickerOpen, setPickerOpen] = useState(false)
  const covered = useOverlayLayerCovered()
  const report = useGitHubCiReport(value, !covered)
  const repos = <button className="admin-button admin-button-secondary min-h-11" type="button"
    onClick={() => setPickerOpen(true)}>{t('ciPage.chooseRepositories', { count: value.repositories.length })}</button>
  const table = <DataTable label={t('dashboard.ci')} expandable={false} loading={report.isLoading}
    rows={sortCiPullRequests(report.data?.pullRequests ?? [], value.sort)} rowKey={pull => pull.url}
    empty={t(report.data?.incomplete ? 'ciPage.unconfirmed' : 'ciPage.clear')}
    columns={[{ key: 'pull', header: t('dashboard.ciPullRequests'), render: pull => (
      <a className="ci-pull-link flex min-h-11 flex-col gap-1 break-words py-2" href={pull.url}
        target="_blank" rel="noopener noreferrer">
        <span className="text-xs text-[color:var(--tx3)]">{pull.repository} #{pull.number}</span>
        <strong className="flex items-center gap-2">{pull.title}<Icon name="arrowUpRight" size="sm" /></strong>
        <span className="text-xs text-[color:var(--tx3)]">{t('ciPage.updated', {
          time: formatRelativeTime(pull.updatedAt, locale),
        })}</span>
      </a>
    ) }]} />
  return <div className="grid min-w-0 gap-5">
    {value.repositories.length ? <div className="flex flex-wrap items-end gap-3">
      <div className="grid gap-2 text-sm"><span>{t('ciPage.repositories')}</span>{repos}</div>
      <div className="grid gap-2 text-sm">
        <label htmlFor={settingsId + '-limit'}>{t('ciPage.perRepository')}</label>
        <select className="admin-input min-h-11" id={settingsId + '-limit'} value={value.perRepository}
          onChange={event => update({ ...value, perRepository: Number(event.target.value) })}>
          {Array.from({ length: 20 }, (_, index) => index + 1).map(count => <option key={count}>{count}</option>)}
        </select>
      </div>
      <div className="grid gap-2 text-sm">
        <label htmlFor={settingsId + '-sort'}>{t('ciPage.sort')}</label>
        <select className="admin-input min-h-11" id={settingsId + '-sort'} value={value.sort}
          onChange={event => update({ ...value, sort: event.target.value as CiPreferences['sort'] })}>
          {(['newest', 'oldest', 'repository'] as const).map(sort =>
            <option key={sort} value={sort}>{t('ciPage.sortBy.' + sort)}</option>)}
        </select>
      </div>
      <button className="admin-button admin-button-secondary min-h-11" type="button" disabled={report.isFetching}
        onClick={() => { void report.refetch() }}>{t('ciPage.refresh')}</button>
    </div> : null}
    {value.repositories.length || !preferences.saved ? <p className="text-xs text-[color:var(--tx3)]"
      role={preferences.saved ? undefined : 'status'}>
      {t(preferences.saved ? 'ciPage.savedOnDevice' : 'ciPage.notSaved')}
    </p> : null}
    {!value.repositories.length ? <EmptyState action={repos} className="py-16" title={t('ciPage.chooseTitle')}>
      {t('ciPage.chooseDescription')}
    </EmptyState> : report.isLoading ? table : <QueryState className="github-ci-query py-8" query={report}
      loadingLabel={t('ciPage.loading')} errorLabel={t('ciPage.loadError')}>
      {() => <>
        {report.data?.incomplete ? <p role="status" className="text-sm text-[color:var(--tx2)]">
          {t('ciPage.incomplete')}</p> : null}
        {table}
        {report.data ? <p className="text-xs text-[color:var(--tx3)]">{t('dashboard.ciChecked', {
          time: formatRelativeTime(report.data.checkedAt, locale),
        })}</p> : null}
      </>}
    </QueryState>}
    {report.isError && value.repositories.length ? <div>
      <button className="admin-button admin-button-secondary min-h-11" type="button"
        onClick={() => openRoute(connection.appPath)}>{t('ciPage.manageConnection')}</button>
    </div> : null}
    <CiRepositoryPicker open={pickerOpen} onClose={() => setPickerOpen(false)} selected={value.repositories}
      onChange={repositories => update({ ...value, repositories })} />
  </div>
}
