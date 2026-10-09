import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import type { CrmField } from '@nessie/schemas'
import { CrmTeamSelect } from '../../components/features/comms/crm-records/CrmTeamSelect'
import { CrmFieldDefinitionDialog } from '../../components/features/comms/crm-records/CrmFieldDefinitionDialog'
import { CrmArchiveFieldDialog } from '../../components/features/comms/crm-records/CrmArchiveFieldDialog'
import { Input, Select } from '../../components/shared/FormControls'
import { EmptyState } from '../../components/shared/EmptyState'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { Row, RowList } from '../../components/shared/RowList'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { SettingsGroup, SettingsLinkRow } from '../../components/shared/SettingsRows'
import { Notice } from '../../components/primitives/Notice'
import { useCustomerAuthorities } from '../../facades/comms-crm/hooks'
import { crmObjectsPath, crmProfilePath, useCrmCatalog } from '../../facades/comms-crm/profiles'
import { useCrmIdentity, useCrmRecordSchema } from '../../facades/comms-crm/records'

const CommsCrmFieldsBody = () => {
  const { t } = useTranslation('commsCrm')
  const { kind: routeKind } = useParams()
  const kind = routeKind === 'objects' ? 'objects' : routeKind === 'businesses' ? 'businesses' : 'contacts'
  const [params, setParams] = useSearchParams()
  const authorities = useCustomerAuthorities()
  const teams = (authorities.data?.teams ?? []).filter((team) =>
    authorities.data?.authorities.some((row) => row.teamId === team.id),
  )
  const teamId = params.get('team') ?? (teams.length === 1 ? (teams[0]?.id ?? '') : '')
  const authority = authorities.data?.authorities.find((row) => row.teamId === teamId)
  const catalog = useCrmCatalog(authority ? { provider: authority.provider, teamId } : null)
  const objectId = params.get('object') ?? ''
  const query = useCrmRecordSchema(
    authority && (kind !== 'objects' || objectId)
      ? {
          kind,
          provider: authority.provider,
          teamId,
          ...(objectId ? { objectId } : {}),
          authorityId: catalog.data?.authorityId,
          authorityVersion: catalog.data?.authorityVersion,
        }
      : null,
  )
  const schema = query.isSuccess ? query.data : null
  const [editing, setEditing] = useState<CrmField | 'new' | null>(null)
  const [archive, setArchive] = useState<CrmField | null>(null)
  const [search, setSearch] = useState('')
  const fields =
    schema?.fields.filter(
      (field) => field.custom && field.label.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
    ) ?? []
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={
          schema?.canConfigure
            ? [
                {
                  id: 'add-field',
                  label: t('fields.add'),
                  priority: 100,
                  primary: true,
                  onSelect: () => setEditing('new'),
                },
              ]
            : undefined
        }
        title={
          kind === 'objects'
            ? t('fields.title')
            : t(kind === 'businesses' ? 'fields.businessTitle' : 'fields.contactTitle')
        }
      />
      {schema && editing ? (
        <CrmFieldDefinitionDialog
          field={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          schema={schema}
        />
      ) : null}
      {schema && archive ? (
        <CrmArchiveFieldDialog field={archive} onClose={() => setArchive(null)} schema={schema} />
      ) : null}
      <PageBody>
        <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={authorities}>
          {() => (
            <div className="grid gap-4">
              <CrmTeamSelect
                onChange={(id) => {
                  setEditing(null)
                  setArchive(null)
                  setParams(id ? { team: id } : {}, { replace: true })
                }}
                teams={teams}
                value={teamId}
              />
              {kind === 'objects' && catalog.data ? (
                <Select
                  aria-label={t('profiles.object')}
                  value={objectId}
                  onChange={(event) => {
                    setEditing(null)
                    setArchive(null)
                    setParams(
                      (previous) => {
                        const next = new URLSearchParams(previous)
                        next.set('object', event.target.value)
                        return next
                      },
                      { replace: true },
                    )
                  }}
                >
                  <option value="">{t('profiles.chooseObject')}</option>
                  {catalog.data.objects.map((object) => (
                    <option key={object.id} value={object.id}>
                      {object.label}
                    </option>
                  ))}
                </Select>
              ) : null}
              {!authority || (kind === 'objects' && !objectId) ? (
                <EmptyState
                  action={
                    <Link className="admin-button admin-button-secondary" to="/comms/crm-settings">
                      {t('create.configure')}
                    </Link>
                  }
                >
                  {t(teams.length ? 'fields.chooseTeam' : 'create.noCrm')}
                </EmptyState>
              ) : (
                <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={query}>
                  {() =>
                    schema ? (
                      <>
                        {!schema.canConfigure ? (
                          <Notice tone="neutral">{t('fields.adminRequired')}</Notice>
                        ) : null}
                        <Input
                          aria-label={t('fields.search')}
                          onChange={(event) => setSearch(event.target.value)}
                          placeholder={t('fields.search')}
                          type="search"
                          value={search}
                        />
                        {fields.length ? (
                          <RowList label={t('fields.title')}>
                            {fields.map((field) => (
                              <Row
                                trailing={
                                  schema.canConfigure && field.archivable ? (
                                    <div className="flex flex-wrap gap-2">
                                      {field.type !== 'unsupported' ? (
                                        <button
                                          className="admin-button admin-button-secondary admin-button-compact"
                                          onClick={() => setEditing(field)}
                                          type="button"
                                        >
                                          {t('fields.edit')}
                                        </button>
                                      ) : null}
                                      <button
                                        className="admin-button admin-button-secondary admin-button-compact"
                                        onClick={() => setArchive(field)}
                                        type="button"
                                      >
                                        {t('fields.archive')}
                                      </button>
                                    </div>
                                  ) : undefined
                                }
                                key={field.key}
                                subtitle={t(`fields.types.${field.type}`)}
                                title={field.label}
                              />
                            ))}
                          </RowList>
                        ) : (
                          <EmptyState>{t('fields.empty')}</EmptyState>
                        )}
                        {schema.canConfigure ? (
                          <SettingsGroup title={t('settings.title')}>
                            <SettingsLinkRow title={t('profiles.setup.title')} to={crmProfilePath(schema)} />
                            <SettingsLinkRow title={t('profiles.objects')} to={crmObjectsPath(schema)} />
                          </SettingsGroup>
                        ) : null}
                      </>
                    ) : null
                  }
                </QueryState>
              )}
            </div>
          )}
        </QueryState>
      </PageBody>
    </div>
  )
}

export const CommsCrmFieldsPage = () => {
  const identity = useCrmIdentity()
  const { kind } = useParams()
  const [params] = useSearchParams()
  return <CommsCrmFieldsBody key={`${identity}:${kind}:${params.get('team')}:${params.get('object')}`} />
}
