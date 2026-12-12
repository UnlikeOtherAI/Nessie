import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import type { CrmField } from '@nessie/schemas'
import { CrmFieldDefinitionDialog } from '../../components/features/comms/crm-records/CrmFieldDefinitionDialog'
import { CrmMutationFeedback } from '../../components/features/comms/crm-records/CrmMutationFeedback'
import { Button } from '../../components/primitives/Button'
import { Dialog } from '../../components/shared/Dialog'
import { Input, Select } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { useSearchParamPatch } from '../../hooks/useUrlParams'
import { EmptyState } from '../../components/shared/EmptyState'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { Row, RowList } from '../../components/shared/RowList'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { SettingsGroup, SettingsLinkRow } from '../../components/shared/SettingsRows'
import { Notice } from '../../components/primitives/Notice'
import { useCustomerAuthorities } from '../../facades/comms-crm/hooks'
import { crmObjectsPath, useCrmCatalog } from '../../facades/comms-crm/profiles'
import { useCrmAction, useCrmIdentity, useCrmRecordSchema } from '../../facades/comms-crm/records'
import type { CrmObject } from '@nessie/schemas'

const ArchiveFieldDialog = (
  { schema, field, onClose }: { schema: CrmObject; field: CrmField; onClose: () => void }
) => {
  const { t } = useTranslation('commsCrm')
  const action = useCrmAction(schema, onClose)
  return (
    <Dialog dismissDisabled={action.pending} onClose={onClose} open title={t('fields.archiveTitle', { name: field.label })}>
      <div className="grid gap-4">
        <p className="text-sm text-[color:var(--tx2)]">{t('fields.archiveHelp')}</p>
        <CrmMutationFeedback action={action} />
        <div className="flex justify-end gap-2">
          <Button disabled={action.pending} onClick={onClose}>{t('fields.cancel')}</Button>
          <Button disabled={action.pending || action.result?.state === 'confirmation'} onClick={() => void action.run({
            method: 'post', path: `/fields/${encodeURIComponent(field.key)}/archive`,
            body: { authorityVersion: schema.authorityVersion, schemaVersion: schema.schemaVersion, confirmed: true },
          })} variant="primary">{t('fields.archive')}</Button>
        </div>
      </div>
    </Dialog>
  )
}

const CommsCrmFieldsBody = () => {
  const { t } = useTranslation('commsCrm')
  const { kind: routeKind } = useParams()
  const kind = routeKind === 'objects' ? 'objects' : routeKind === 'businesses' ? 'businesses' : 'contacts'
  const [params, setParams] = useSearchParams()
  const [, patchParams] = useSearchParamPatch()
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
        <ArchiveFieldDialog field={archive} onClose={() => setArchive(null)} schema={schema} />
      ) : null}
      <PageBody>
        <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={authorities}>
          {() => (
            <div className="grid gap-4">
              <FormField label={t('settings.team')}>
                <Select onChange={(event) => {
                  setEditing(null)
                  setArchive(null)
                  setParams(event.target.value ? { team: event.target.value } : {}, { replace: true })
                }} value={teamId}>
                  <option value="">{t('fields.chooseTeam')}</option>
                  {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                </Select>
              </FormField>
              {kind === 'objects' && catalog.data ? (
                <Select
                  aria-label={t('profiles.object')}
                  value={objectId}
                  onChange={(event) => {
                    setEditing(null)
                    setArchive(null)
                    patchParams({ object: event.target.value })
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
                    <Link className="admin-button admin-button-secondary" to="/admin/apps/deep-crm">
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
                                        <Button compact onClick={() => setEditing(field)} variant="secondary">
                                          {t('fields.edit')}
                                        </Button>
                                      ) : null}
                                      <Button compact onClick={() => setArchive(field)} variant="secondary">
                                        {t('fields.archive')}
                                      </Button>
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
                          <SettingsGroup title={t('fields.customData')}>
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
