import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import { CreateBusinessDialog } from '../../components/features/comms/crm-records/CreateBusinessDialog'
import { CrmTeamSelect } from '../../components/features/comms/crm-records/CrmTeamSelect'
import { Input } from '../../components/shared/FormControls'
import { EmptyState } from '../../components/shared/EmptyState'
import { Notice } from '../../components/primitives/Notice'
import { PageBody } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { QueryState } from '../../components/shared/QueryState'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { Row, RowList } from '../../components/shared/RowList'
import { useCustomerAuthorities } from '../../facades/comms-crm/hooks'
import { crmFieldsPath, crmRecordPath, useCrmDirectory } from '../../facades/comms-crm/records'

export const CommsBusinessesPage = () => {
  const { t } = useTranslation('commsCrm')
  const [params, setParams] = useSearchParams(); const [creating, setCreating] = useState(false)
  const teamId = params.get('team') ?? ''; const search = params.get('q') ?? ''
  const authorities = useCustomerAuthorities()
  const teams = (authorities.data?.teams
    ?? []).filter((team) => authorities.data?.authorities.some((row) => row.teamId === team.id))
  const list = useCrmDirectory('businesses', teamId, search)
  const update = (key: string, value: string) => setParams((previous) => {
    const next = new URLSearchParams(previous)
    if (value) next.set(key, value); else next.delete(key)
    for (const name of ['cursor', 'page', 'direction', 'trail']) next.delete(name)
    return next
  }, { replace: true })
  const failures = list.query.data?.data.scopes.filter((scope) => scope.status !== 'ready') ?? []
  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader actions={[
      { id: 'business-fields', kind: 'link', href: crmFieldsPath('businesses', teamId),
        label: t('fields.title'), priority: 60 },
      { id: 'add-business', onSelect: () => setCreating(true), label: t('businesses.add'), primary: true,
        priority: 100 },
    ]} title={t('businesses.title')} />
    {creating ? <CreateBusinessDialog onClose={() => setCreating(false)} /> : null}
    <PageBody><div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <CrmTeamSelect allowAll onChange={(id) => update('team', id)} teams={teams} value={teamId} />
        <div className="self-end"><Input aria-label={t('businesses.search')} onChange={(event) => update('q',
          event.target.value)}
          placeholder={t('businesses.search')} type="search" value={search} /></div>
      </div>
      {failures.map((failure) => <Notice key={failure.teamId} tone="warning">
        {teams.find((team) => team.id === failure.teamId)?.name}: {t(`fields.errors.${failure.status}`,
          { defaultValue: t('fields.loadFailed') })}
      </Notice>)}
      <QueryState errorLabel={t('businesses.failed')} loadingLabel={t('loading')} query={list.query}>
        {() => list.items.length ? <RowList label={t('businesses.title')}>
          {list.items.map((record) => <Row href={crmRecordPath({ kind: 'businesses', teamId: record.teamId,
            provider: record.provider }, record.id)}
            key={`${record.provider}:${record.teamId}:${record.id}`} subtitle={teams.find((team) => team.id === record.teamId)?.name}
            title={record.displayName} />)}
        </RowList> : <EmptyState action={teams.length === 0 ? <Link className="admin-button admin-button-secondary" to="/comms/crm-settings">
          {t('create.configure')}</Link> : undefined}>{t(teams.length === 0 ? 'create.noCrm' : 'businesses.empty')}</EmptyState>}
      </QueryState>
      {!teamId && list.query.data?.data.scopes.some((scope) => scope.nextCursor) ? <p className="text-sm text-[color:var(--tx3)]">
        {t('fields.chooseTeamToContinue')}
      </p> : null}
      <PaginationFooter canNext={list.canNext} canPrevious={list.canPrevious} label={list.label}
        onPageChange={list.onPageChange} onPageSizeChange={list.onPageSizeChange}
        page={list.page} pageCount={list.pageCount} pageSize={list.pageSize} />
    </div></PageBody>
  </div>
}
