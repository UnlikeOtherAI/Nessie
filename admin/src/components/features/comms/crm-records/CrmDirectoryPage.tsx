import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import type { CrmRecordKind, ClientProfileRole } from '@nessie/schemas'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import { crmFieldsPath, crmRecordPath, useCrmDirectory } from '../../../../facades/comms-crm/records'
import { crmProfilePath, crmObjectsPath, useCrmCatalog } from '../../../../facades/comms-crm/profiles'
import { CreateCrmRecordDialog } from './CreateCrmRecordDialog'
import { CrmTeamSelect } from './CrmTeamSelect'
import { Input } from '../../../shared/FormControls'
import { EmptyState } from '../../../shared/EmptyState'
import { Notice } from '../../../primitives/Notice'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { QueryState } from '../../../shared/QueryState'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { Row, RowList } from '../../../shared/RowList'

/** One directory serves businesses, mapped places and arbitrary provider objects. */
export const CrmDirectoryPage = ({ kind, role }: { kind: CrmRecordKind; role?: ClientProfileRole }) => {
  const { t } = useTranslation('commsCrm')
  const navigate = useNavigate()
  const { me } = useAuthSession()
  const route = useParams()
  const [params, setParams] = useSearchParams()
  const [creating, setCreating] = useState(false)
  const teamId = route.teamId ?? params.get('team') ?? ''
  const search = params.get('q') ?? ''
  const authorities = useCustomerAuthorities()
  const teams = (authorities.data?.teams ?? []).filter((team) =>
    authorities.data?.authorities.some((row) => row.teamId === team.id),
  )
  const fixed = Boolean(route.teamId)
  const authority = authorities.data?.authorities.find(
    (row) =>
      row.teamId === (teamId || me?.context.teamId) && (!route.provider || row.provider === route.provider),
  )
  const authorityScope = authority ? { provider: authority.provider, teamId: authority.teamId } : null
  const catalog = useCrmCatalog(authorityScope)
  const object = catalog.data?.objects.find((item) => item.id === route.objectId)
  const list = useCrmDirectory(kind, teamId, search, object?.id, {
    enabled: kind !== 'objects' || Boolean(role || object),
    role,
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
  const update = (key: string, value: string) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (value) next.set(key, value)
        else next.delete(key)
        for (const name of ['cursor', 'page', 'direction', 'trail']) next.delete(name)
        return next
      },
      { replace: true },
    )
  const title =
    kind === 'businesses'
      ? t('businesses.title')
      : role
        ? t(`profiles.roles.${role}`)
        : (object?.label ?? t('profiles.objects'))
  const failures = list.query.data?.data.scopes.filter((scope) => scope.status !== 'ready') ?? []
  const objectIndex = kind === 'objects' && !role && !route.objectId
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        onBack={fixed ? () => void navigate('/comms/businesses') : undefined}
        actions={[
          ...(authorityScope
            ? [
                {
                  id: 'profile-model',
                  kind: 'link' as const,
                  href: crmProfilePath(authorityScope),
                  label: t('profiles.setup.title'),
                  priority: 40,
                },
              ]
            : []),
          // Fields and Add write to the CRM: without one chosen they would open
          // onto a refusal, so the header waits for it.
          ...(authorityScope && (object || kind === 'businesses')
            ? [
                {
                  id: 'record-fields',
                  kind: 'link' as const,
                  href: crmFieldsPath(kind, teamId, object?.id),
                  label: t('fields.title'),
                  priority: 60,
                },
              ]
            : []),
          ...(authorityScope && !objectIndex && (kind === 'businesses' || createScope)
            ? [
                {
                  id: 'add-record',
                  onSelect: () => setCreating(true),
                  label: t(kind === 'businesses' ? 'businesses.add' : 'profiles.createRecord'),
                  primary: true,
                  priority: 100,
                },
              ]
            : []),
        ]}
        title={title}
      />
      {creating ? (
        <CreateCrmRecordDialog kind={kind} scope={createScope} onClose={() => setCreating(false)} />
      ) : null}
      <PageBody>
        <div className="grid gap-4">
          {/* One team is the whole directory: a select of one chooses nothing. */}
          {!fixed && teams.length > 1 ? (
            <CrmTeamSelect allowAll onChange={(id) => update('team', id)} teams={teams} value={teamId} />
          ) : null}
          {objectIndex ? (
            <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={catalog}>
              {() => (
                <RowList label={t('profiles.objects')}>
                  {catalog.data?.objects.map((item) => (
                    <Row key={item.id} title={item.label} href={crmObjectsPath(catalog.data!, item.id)} />
                  ))}
                </RowList>
              )}
            </QueryState>
          ) : (
            <>
              {/* A search over no records searches nothing: it waits for a
                  first record, unless a search is what emptied the list. */}
              {search.trim() || list.items.length > 0 || list.query.isLoading ? (
                <Input
                  aria-label={t('profiles.searchRecords')}
                  onChange={(event) => update('q', event.target.value)}
                  placeholder={t('profiles.searchRecords')}
                  type="search"
                  value={search}
                />
              ) : null}
              {failures.map((failure) => (
                <Notice key={failure.teamId} tone="warning">
                  {teams.find((team) => team.id === failure.teamId)?.name}:{' '}
                  {t(`fields.errors.${failure.status}`, { defaultValue: t('fields.loadFailed') })}
                </Notice>
              ))}
              <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={list.query}>
                {() =>
                  list.items.length ? (
                    <RowList label={title}>
                      {list.items.map((record) => (
                        <Row
                          href={crmRecordPath(
                            {
                              kind: 'objects',
                              teamId: record.teamId,
                              provider: record.provider,
                              objectId: record.objectId,
                            },
                            record.id,
                          )}
                          key={`${record.authorityId}:${record.objectId}:${record.id}`}
                          subtitle={teams.find((team) => team.id === record.teamId)?.name}
                          title={record.displayName}
                        />
                      ))}
                    </RowList>
                  ) : search.trim() ? (
                    <EmptyState>{t('profiles.noMatch')}</EmptyState>
                  ) : !authorityScope ? (
                    // Nowhere to keep a record yet: the one doorway is where
                    // records are kept, for whoever may choose it.
                    <EmptyState
                      action={
                        authorities.data?.teams.some((team) => team.canConfigure) ? (
                          <Link className="admin-button admin-button-primary admin-button-compact" to="/comms/crm-settings">
                            {t('create.configure')}
                          </Link>
                        ) : undefined
                      }
                    >
                      {t('create.noCrm')}
                    </EmptyState>
                  ) : (
                    <EmptyState
                      action={
                        !objectIndex && (kind === 'businesses' || createScope) ? (
                          <button className="admin-button admin-button-primary admin-button-compact"
                            onClick={() => setCreating(true)} type="button">
                            {t(kind === 'businesses' ? 'businesses.add' : 'profiles.createRecord')}
                          </button>
                        ) : undefined
                      }
                    >
                      {t(kind === 'businesses' ? 'businesses.noneYet'
                        : role === 'location' ? 'profiles.noLocations' : 'profiles.noRecords')}
                    </EmptyState>
                  )
                }
              </QueryState>
              {!teamId && list.query.data?.data.scopes.some((scope) => scope.nextCursor) ? (
                <p className="text-sm text-[color:var(--tx3)]">{t('fields.chooseTeamToContinue')}</p>
              ) : null}

            </>
          )}
        </div>
      </PageBody>
      {!objectIndex ? <PageFooter><PaginationFooter
                canNext={list.canNext}
                canPrevious={list.canPrevious}
                label={list.label}
                onPageChange={list.onPageChange}
                onPageSizeChange={list.onPageSizeChange}
                page={list.page}
                pageCount={list.pageCount}
                pageSize={list.pageSize}
              /></PageFooter> : null}
    </div>
  )
}
