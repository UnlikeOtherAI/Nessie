import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import type { CrmRecordKind, ClientProfileRole, CrmObject } from '@nessie/schemas'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import { crmFieldsPath, useCrmDirectory, useCrmRecordSchemas } from '../../../../facades/comms-crm/records'
import { crmObjectsPath, useCrmCatalog } from '../../../../facades/comms-crm/profiles'
import { firstPageParams, pagedListParamNames } from '../../../../facades/pagination/cursor-trail'
import { CreateCrmRecordDialog } from './CreateCrmRecordDialog'
import { directoryColumns, directoryScopeKey, type DirectoryRecord } from './directory-columns'
import { DataTable } from '../../../shared/DataTable'
import { Select } from '../../../shared/FormControls'
import { EmptyState } from '../../../shared/EmptyState'
import { ListToolbar } from '../../../shared/ListToolbar'
import { Notice } from '../../../primitives/Notice'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { QueryState } from '../../../shared/QueryState'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { Row, RowList } from '../../../shared/RowList'

/** Setup a team's CRM administrator finishes; anyone else is told so rather than sent to the assistant. */
const ADMIN_SETUP_FAILURES = new Set(['CRM_MODEL_UNCONFIGURED', 'CRM_MAPPING_INVALID', 'CRM_MODEL_CONFLICT'])

/**
 * One directory serves businesses, locations and any other record type the
 * CRM keeps: a table that says the few things worth knowing about each
 * record beside its name, with search and Add above it from the first
 * visit, and the one explanation in its body until the first record exists.
 */
export const CrmDirectoryPage = ({ kind, role }: { kind: CrmRecordKind; role?: ClientProfileRole }) => {
  const { t, i18n } = useTranslation('commsCrm')
  const navigate = useOpenRoute()
  const { me } = useAuthSession()
  const route = useParams()
  const [params, setParams] = useSearchParams()
  const [creating, setCreating] = useState(false)
  const teamFilter = route.teamId ?? params.get('team') ?? ''
  const search = params.get('q') ?? ''
  const recordState = params.get('state') === 'deleted' ? 'deleted' : 'active'
  const authorities = useCustomerAuthorities()
  const teams = (authorities.data?.teams ?? []).filter((team) =>
    authorities.data?.authorities.some((row) => row.teamId === team.id),
  )
  // The directory cursor belongs to one CRM. The API exposes only the selected
  // team's authority, even when the picker has nothing to show.
  const teamId = teamFilter || (teams.length === 1 ? teams[0]?.id ?? '' : '')
  const fixed = Boolean(route.teamId)
  const authority = authorities.data?.authorities.find(
    (row) =>
      row.teamId === (teamId || me?.context.teamId) && (!route.provider || row.provider === route.provider),
  )
  const authorityScope = authority ? { provider: authority.provider, teamId: authority.teamId } : null
  const catalog = useCrmCatalog(authorityScope)
  const object = catalog.data?.objects.find((item) => item.id === route.objectId)
  const list = useCrmDirectory(kind, teamId, search, object?.id, {
    enabled: Boolean(teamFilter || !authorities.isPending) && (kind !== 'objects' || Boolean(role || object)),
    // An explicit-team link may predate `scope` and keeps its page; one that
    // names another team's scope drops that team's cursor.
    scope: teamFilter && !params.has('scope') ? undefined : teamId || undefined,
    role, recordState,
  })
  const activeAuthority = authorities.data?.authorities.find((row) => row.teamId === me?.context.teamId)
  const activeScope = activeAuthority
    ? { provider: activeAuthority.provider, teamId: activeAuthority.teamId }
    : null
  const activeCatalog = useCrmCatalog(!fixed && role ? activeScope : null)
  const creationCatalog = !fixed && role ? activeCatalog.data : catalog.data
  const creationAuthority = !fixed && role ? activeScope : authorityScope
  const createObjectId = role ? creationCatalog?.mapping?.objects[role] : object?.id
  const createScope =
    creationAuthority && createObjectId
      ? { ...creationAuthority, kind: 'objects' as const, objectId: createObjectId }
      : undefined
  const canAdd = recordState === 'active' && Boolean(authorityScope && (kind === 'businesses' || createScope))
  // The rows' schemas, one read per object type on the page, so a choice
  // reads as its label rather than its key.
  const scopes = [...new Map(list.items.map((record) => [directoryScopeKey(record), record])).values()]
    .map((record) => ({
      authorityId: record.authorityId, authorityVersion: record.authorityVersion, kind: 'objects' as const,
      objectId: record.objectId, provider: record.provider, teamId: record.teamId,
    }))
  const schemaQueries = useCrmRecordSchemas(scopes)
  const schemas = new Map<string, CrmObject | undefined>(
    scopes.map((scope, index) => [directoryScopeKey(scope), schemaQueries[index]?.data]),
  )
  const update = (key: string, value: string) =>
    setParams(
      (previous) => {
        const next = firstPageParams(previous, pagedListParamNames(''))
        if (value) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: true },
    )
  const shape = kind === 'businesses' ? 'business' : role === 'location' ? 'location' : 'other'
  const title =
    kind === 'businesses'
      ? t('businesses.title')
      : role
        ? t(`profiles.roles.${role}`)
        : (object?.label ?? t('profiles.objects'))
  const addLabel = t(kind === 'businesses' ? 'businesses.add' : role === 'location' ? 'profiles.addLocation' : 'profiles.createRecord')
  const failures = list.query.data?.data.scopes.filter((scope) => scope.status !== 'ready') ?? []
  const failureCopy = (failure: { teamId: string; status: string }) =>
    ADMIN_SETUP_FAILURES.has(failure.status)
      && !authorities.data?.teams.find((team) => team.id === failure.teamId)?.canConfigure
      ? t(`fields.memberErrors.${failure.status}`)
      : t(`fields.errors.${failure.status}`, { defaultValue: t('fields.loadFailed') })
  // A named object can only be queried after its type has been resolved in this team's catalogue.
  const needsCatalog = kind === 'objects' && !role && Boolean(authorityScope)
  const objectIndex = needsCatalog && !route.objectId
  const prerequisite = needsCatalog ? catalog : authorities
  const columns = directoryColumns({
    locale: i18n.resolvedLanguage ?? i18n.language,
    schemas,
    shape,
    t,
    teamName: (id) => (teams.length > 1 ? teams.find((team) => team.id === id)?.name : undefined),
  })
  const addButton = canAdd ? (
    <button className="admin-button admin-button-primary admin-button-compact" onClick={() => setCreating(true)} type="button">
      {addLabel}
    </button>
  ) : undefined
  const empty = !authorityScope ? (
    // Nowhere to keep a record yet: the one doorway is where records are
    // kept, for whoever may choose it.
    <EmptyState
      action={
        authorities.data?.teams.some((team) => team.canConfigure) ? (
          <Link className="admin-button admin-button-primary admin-button-compact" to="/admin/apps/deep-crm">
            {t('create.configure')}
          </Link>
        ) : undefined
      }
    >
      {t('create.noCrm')}
    </EmptyState>
  ) : recordState === 'deleted' && !search.trim() ? (
    <EmptyState>{t('recordLifecycle.empty')}</EmptyState>
  ) : search.trim() ? (
    <EmptyState>{t('profiles.noMatch')}</EmptyState>
  ) : (
    <EmptyState action={addButton}>
      {t(kind === 'businesses' ? 'businesses.noneYet'
        : role === 'location' ? 'profiles.noLocations' : 'profiles.noRecords')}
    </EmptyState>
  )
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        onBack={fixed ? () => void navigate('/comms/businesses') : undefined}
        actions={[
          // Fields and Add write to the CRM: without one chosen they would open
          // onto a refusal, so the header waits for it.
          ...(authorityScope && (object || kind === 'businesses')
            ? [
                {
                  id: 'record-fields',
                  kind: 'link' as const,
                  href: crmFieldsPath(kind, teamFilter, object?.id),
                  label: t('fields.title'),
                  priority: 60,
                },
              ]
            : []),
          ...(canAdd && !objectIndex
            ? [{ id: 'add-record', label: addLabel, onSelect: () => setCreating(true), primary: true, priority: 100 }]
            : []),
        ]}
        title={title}
      />
      {creating ? (
        <CreateCrmRecordDialog kind={kind} onClose={() => setCreating(false)} role={role} scope={createScope} />
      ) : null}
      <PageBody>
        <div className="grid gap-4">
          <QueryState query={prerequisite} loadingLabel={t('loading')}
            errorLabel={t(needsCatalog ? 'fields.loadFailed' : 'create.loadFailed')}>
            {() => {
              if (!authorityScope) return empty
              if (objectIndex) return (
                <RowList label={t('profiles.objects')}>
                  {catalog.data?.objects.map((item) => (
                    <Row key={item.id} title={item.label} href={crmObjectsPath(catalog.data!, item.id)} />
                  ))}
                </RowList>
              )
              if (needsCatalog && !object) return <EmptyState>{t('profiles.unknownRecordType')}</EmptyState>
              return <>
                <ListToolbar
                  search={{
                    label: t(kind === 'businesses' ? 'businesses.search'
                      : role === 'location' ? 'directory.searchLocations' : 'profiles.searchRecords'),
                    onChange: (value) => update('q', value),
                    value: search,
                  }}
                >
                  <Select aria-label={t('recordLifecycle.show')} size="compact" value={recordState}
                    onChange={event => update('state', event.target.value)}>
                    <option value="active">{t('recordLifecycle.active')}</option>
                    <option value="deleted">{t('recordLifecycle.deleted')}</option>
                  </Select>
                  {/* One team is the whole directory: a select of one chooses nothing. */}
                  {!fixed && teams.length > 1 ? (
                    <Select aria-label={t('settings.team')} onChange={(event) => update('team', event.target.value)}
                      size="compact" value={teamFilter}>
                      <option value="">{t('contacts.allTeams')}</option>
                      {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                    </Select>
                  ) : null}
                </ListToolbar>
                {failures.map((failure) => (
                  <Notice key={failure.teamId} tone="warning">
                    {teams.find((team) => team.id === failure.teamId)?.name}:{' '}
                    {failureCopy(failure)}
                  </Notice>
                ))}
                <QueryState query={list.query} loadingLabel={t('loading')}
                  errorLabel={t(kind === 'businesses' ? 'businesses.failed' : 'fields.loadFailed')}>
                  {() => failures.length > 0 && list.items.length === 0 ? null : (
                    <DataTable<DirectoryRecord>
                      columns={columns}
                      emptyRow={empty}
                      expandable={false}
                      label={t('directory.tableLabel')}
                      layout="fixed"
                      rowKey={(record) => `${record.authorityId}:${record.objectId}:${record.id}`}
                      rows={list.items}
                    />
                  )}
                </QueryState>
                {!teamId && list.query.data?.data.scopes.some((scope) => scope.nextCursor) ? (
                  <p className="text-sm text-[color:var(--tx3)]">{t('fields.chooseTeamToContinue')}</p>
                ) : null}
              </>
            }}
          </QueryState>
        </div>
      </PageBody>
      {authorityScope && (!needsCatalog || object) && !prerequisite.isError
        && (list.items.length > 0 || list.canNext || list.canPrevious) ? (
        <PageFooter>
          <PaginationFooter
            canNext={list.canNext}
            canPrevious={list.canPrevious}
            label={list.label}
            onPageChange={list.onPageChange}
            onPageSizeChange={list.onPageSizeChange}
            page={list.page}
            pageCount={list.pageCount}
            pageSize={list.pageSize}
          />
        </PageFooter>
      ) : null}
    </div>
  )
}
