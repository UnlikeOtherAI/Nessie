import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import {
  ClientRecordReferenceSchema,
  type CrmCatalog,
  type CrmObject,
  type CrmRecord,
  type ClientRelationRole,
} from '@nessie/schemas'
import {
  crmProfilesBase,
  useCrmRelations,
  useCrmRelationRecovery,
} from '../../../../facades/comms-crm/profiles'
import { crmRecordPath, useCrmAction } from '../../../../facades/comms-crm/records'
import { Row, RowList } from '../../../shared/RowList'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { QueryState } from '../../../shared/QueryState'
import { EmptyState } from '../../../shared/EmptyState'
import { Notice } from '../../../primitives/Notice'
import { CrmReferenceInput } from './CrmReferenceInput'
import { CrmMutationFeedback } from './CrmMutationFeedback'
import { CreateCrmRecordDialog } from './CreateCrmRecordDialog'
import { CrmRelationshipSelect, relationshipDisplayPath, relationshipObjectLabel } from './CrmRelationshipSelect'
import { relationshipChoices } from './relationship-choices'

const creationRelations = {
  affiliation: ['affiliation_person', 'affiliation_business', 'affiliation_location'],
  location: ['owned_by', 'operated_by'],
  address: ['address_entity'],
  financial_observation: ['observation_entity'],
  social: ['social_entity'],
} satisfies Record<string, ClientRelationRole[]>

export const CrmRelatedRecords = ({
  catalog,
  schema,
  record,
  relationRoles,
}: {
  catalog: CrmCatalog
  schema: CrmObject
  record: CrmRecord
  relationRoles?: ClientRelationRole[]
}) => {
  const { t } = useTranslation('commsCrm')
  const [params, setParams] = useSearchParams()
  const relations = relationshipChoices(catalog, schema, relationRoles)
  const selected =
    relations.find(
        (item) => item.value === params.get('relationship'),
    ) ?? relations[0]
  const [target, setTarget] = useState<unknown>(null)
  const [picker, setPicker] = useState<string | null>(null)
  const [creating, setCreating] = useState<{
    role: 'affiliation' | 'location' | 'address' | 'financial_observation' | 'social'
    objectId: string
    values: Record<string, unknown>
    context: string
  } | null>(null)
  const list = useCrmRelations(
    catalog,
    schema.objectId,
    record.id,
    selected?.relation.id ?? '',
    selected?.direction ?? 'from',
  )
  const scope = { ...schema, kind: 'objects' as const }
  const recovery = useCrmRelationRecovery(scope, record.id)
  const action = useCrmAction(scope, () => setTarget(null), {
    basePath:
      `${crmProfilesBase(catalog)}` +
      `/objects/${encodeURIComponent(schema.objectId)}/records/${encodeURIComponent(record.id)}`,
    continuationPath: '/relations/continue',
    recovered: recovery.data,
  })
  const mapped = catalog.mapping
  const parentIds = [
    ...(mapped?.relations.legal_parent ?? []),
    ...(mapped?.relations.physical_parent ?? []),
  ]
  const parentField = schema.fields.find(
    (field) =>
      field.relationId === selected?.relation.id ||
      field.relationIds?.includes(selected?.relation.id ?? ''),
  )
  const existingParent = parentField
    ? ClientRecordReferenceSchema.safeParse(record.values[parentField.key])
    : null
  const chosen = ClientRecordReferenceSchema.safeParse(target)
  const isTurnover = Boolean(
    selected && mapped?.relations.current_turnover?.includes(selected.relation.id),
  )
  const isParent = Boolean(selected && parentIds.includes(selected.relation.id))
  const editable = Boolean(
    selected &&
    catalog.capabilities.associationWrite.state === 'ready' &&
    (selected.targetObjectId === null || selected.objectLabel !== null) &&
    !((isParent || isTurnover) && selected.direction === 'to') &&
    !mapped?.relations.affiliation_person?.includes(selected.relation.id) &&
    !mapped?.relations.affiliation_business?.includes(selected.relation.id) &&
    !mapped?.relations.affiliation_location?.includes(selected.relation.id) &&
    !(parentField && (record.redactedKeys.includes(parentField.key)
      || (parentField.readOnly && parentField.config?.nativeRelationWritable !== true && !isParent && !isTurnover))) &&
    !mapped?.relations.observation_entity?.includes(selected.relation.id),
  )
  const write = (
    operation: 'link' | 'unlink' | 'replace_parent' | 'replace_reference',
    objectId: string,
    recordId: string,
  ) => {
    if (!selected) return
    void action.run({
      method: 'post',
      path: '/relations',
      body: {
        authorityVersion: catalog.authorityVersion,
        schemaVersion: catalog.schemaVersion,
        relationId: selected.relation.id,
        direction: selected.direction,
        targetObjectId: objectId,
        targetRecordId: recordId,
        operation,
        confirmed: true,
        ...(['replace_parent', 'replace_reference'].includes(operation) && existingParent?.success
          ? { displacedRecordId: existingParent.data.recordId }
          : {}),
      },
    })
  }
  const doorway = (
    role: 'affiliation' | 'location' | 'address' | 'financial_observation' | 'social',
    field: string,
    multiple = false,
  ) =>
    mapped?.objects[role] &&
    (!relationRoles || relationRoles.some((relation) => creationRelations[role].some((key) => key === relation))) ? (
      <button
        className="admin-button admin-button-secondary"
        type="button"
        key={role}
        disabled={action.pending || action.result?.state === 'partial'}
        onClick={() =>
          setCreating({
            role,
            objectId: mapped.objects[role]!,
            context: JSON.stringify([schema.objectId, record.id, role, field]),
            values: {
              [field]: multiple
                ? [
                    {
                      objectId: schema.objectId,
                      recordId: record.id,
                      displayName: record.displayName,
                    },
                  ]
                : {
                    objectId: schema.objectId,
                    recordId: record.id,
                    displayName: record.displayName,
                  },
            },
          })
        }
      >
        {t(`profiles.add.${role}`)}
      </button>
    ) : null
  return (
    <div className="grid w-full min-w-0 max-w-xl gap-4">
      <div className="flex flex-wrap gap-2">
        {schema.objectId === mapped?.objects.person ? (
          doorway('affiliation', 'person')
        ) : schema.objectId === mapped?.objects.business ? (
          <>
            {doorway('location', 'nessie_owned_by', true)}
            {doorway('affiliation', 'business')}
          </>
        ) : schema.objectId === mapped?.objects.location ? (
          doorway('affiliation', 'location')
        ) : null}
        {[mapped?.objects.person, mapped?.objects.business, mapped?.objects.location].includes(
          schema.objectId,
        ) ? (
          <>
            {doorway('address', 'entity')}
            {doorway('financial_observation', 'entity')}
            {doorway('social', 'entity')}
          </>
        ) : null}
      </div>
      {creating ? (
        <CreateCrmRecordDialog
          kind="objects"
          role={creating.role}
          initialValues={creating.values}
          context={{ key: creating.context, label: record.displayName }}
          scope={{ ...scope, objectId: creating.objectId }}
          onClose={() => setCreating(null)}
        />
      ) : null}
      <CrmMutationFeedback action={action} />
      {selected ? (
        <>
          <CrmRelationshipSelect
            choices={relations} selected={selected} current={record.displayName}
            disabled={action.pending || action.result?.state === 'partial'}
            onChange={(value) => {
              setTarget(null)
              setPicker(null)
              if (action.result?.state === 'done') action.dismiss()
              setParams(
                (previous) => {
                  const next = new URLSearchParams(previous)
                  next.set('relationship', value)
                  return next
                },
                { replace: true },
              )
            }}
          />
          {selected.targetObjectId !== null && selected.objectLabel === null ? (
            <Notice tone="warning">{t('profiles.missingRelationshipType')}</Notice>
          ) : null}
          <QueryState
            errorLabel={t('fields.loadFailed')}
            loadingLabel={t('loading')}
            query={list.query}
          >
            {() =>
              list.items.length ? (
                <RowList label={t('profiles.relationships')}>
                  {list.items.map((entry) => (
                    <Row
                      key={entry.linkId}
                      title={entry.displayName}
                      subtitle={selected.targetObjectId === null
                        ? catalog.objects.find(object => object.id === entry.objectId)?.label
                          ?? t('profiles.unknownRecordType') : undefined}
                      href={crmRecordPath({ ...scope, objectId: entry.objectId }, entry.recordId)}
                      trailing={
                        editable ? (
                          <button
                            className="admin-button admin-button-secondary admin-button-compact"
                            disabled={action.pending || action.result?.state === 'partial'}
                            onClick={(event) => {
                              event.preventDefault()
                              event.stopPropagation()
                              write('unlink', entry.objectId, entry.recordId)
                            }}
                            type="button"
                          >
                            {t('profiles.unlink')}
                          </button>
                        ) : undefined
                      }
                    />
                  ))}
                </RowList>
              ) : (
                <EmptyState>{t('profiles.noMatchingRelationships')}</EmptyState>
              )
            }
          </QueryState>
          {editable && list.items.length > 0 ? (
            <p className="text-sm text-[color:var(--tx3)]">{t('profiles.unlinkHelp')}</p>
          ) : null}
          <PaginationFooter
            canNext={list.canNext}
            canPrevious={list.canPrevious}
            label={list.label}
            page={list.page}
            pageCount={list.pageCount}
            pageSize={list.pageSize}
            onPageChange={list.onPageChange}
            onPageSizeChange={list.onPageSizeChange}
          />
          {editable ? (
            <CrmReferenceInput
              key={selected.value}
              scope={scope}
              pickerId="relationship"
              variant="relationship"
              targets={selected.targetObjectId === null
                ? catalog.objects.map((object) => object.id) : [selected.targetObjectId]}
              chooseLabel={selected.targetObjectId === null ? t('profiles.chooseRecord')
                : t('profiles.chooseRelatedRecord', { object: relationshipObjectLabel(selected, t) })}
              value={target}
              onChange={setTarget}
              disabled={action.pending || action.result?.state === 'partial'}
              open={picker === 'relationship'}
              onOpen={value => {
                setPicker(value)
                if (value && action.result?.state === 'done') action.dismiss()
              }}
            />
          ) : null}
          {(isParent || isTurnover) && existingParent?.success && chosen.success && picker !== 'relationship' ? (
            <Notice tone="warning">
              {t('profiles.replaceParentPreview', {
                previous: existingParent.data.displayName ?? t('profiles.linkedRecord'),
                next: chosen.data.displayName ?? t('profiles.linkedRecord'),
              })}
            </Notice>
          ) : null}
          {editable && chosen.success && picker !== 'relationship' ? (
            <p className="whitespace-normal break-words text-sm" role="status">
              {t('profiles.linkPreview', relationshipDisplayPath(selected, record.displayName,
                chosen.data.displayName ?? t('profiles.linkedRecord'), t))}
            </p>
          ) : null}
          {editable && chosen.success && picker !== 'relationship' ? (
            <button
              className="admin-button admin-button-primary justify-self-start"
              disabled={action.pending || action.result?.state === 'partial'}
              onClick={() =>
                write(
                  existingParent?.success && isParent
                    ? 'replace_parent'
                    : existingParent?.success && isTurnover
                      ? 'replace_reference'
                      : 'link',
                  chosen.data.objectId,
                  chosen.data.recordId,
                )
              }
              type="button"
            >
              {t(
                existingParent?.success && isParent
                  ? 'profiles.replaceParent'
                  : existingParent?.success && isTurnover
                    ? 'profiles.replaceTurnover'
                    : 'profiles.link',
              )}
            </button>
          ) : null}
        </>
      ) : (
        <EmptyState>{t('profiles.noRelatedRecords')}</EmptyState>
      )}
    </div>
  )
}
