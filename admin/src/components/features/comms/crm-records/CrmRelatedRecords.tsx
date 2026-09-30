import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { ClientRecordReferenceSchema, type CrmCatalog, type CrmObject, type CrmRecord } from '@nessie/schemas'
import { crmProfilesBase, useCrmRelations } from '../../../../facades/comms-crm/profiles'
import { crmRecordPath, useCrmAction } from '../../../../facades/comms-crm/records'
import { Row, RowList } from '../../../shared/RowList'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { QueryState } from '../../../shared/QueryState'
import { EmptyState } from '../../../shared/EmptyState'
import { Select } from '../../../shared/FormControls'
import { Notice } from '../../../primitives/Notice'
import { CrmReferenceInput } from './CrmReferenceInput'
import { CrmMutationFeedback } from './CrmMutationFeedback'
import { CreateCrmRecordDialog } from './CreateCrmRecordDialog'

export const CrmRelatedRecords = ({ catalog, schema, record }: {
  catalog: CrmCatalog; schema: CrmObject; record: CrmRecord
}) => {
  const { t } = useTranslation('commsCrm'); const [params, setParams] = useSearchParams()
  const relations = catalog.relations.flatMap((relation) => [
    ...(relation.fromObjectId === null || relation.fromObjectId === schema.objectId ? [{ relation, direction: 'from' as const }] : []),
    ...(relation.toObjectId === null || relation.toObjectId === schema.objectId ? [{ relation, direction: 'to' as const }] : []),
  ])
  const selected = relations.find((item) => `${item.relation.id}:${item.direction}` === params.get('relationship'))
    ?? relations[0]
  const [target, setTarget] = useState<unknown>(null); const [picker, setPicker] = useState<string | null>(null)
  const [creating, setCreating] = useState<{ objectId: string; values: Record<string, unknown> } | null>(null)
  const list = useCrmRelations(catalog, schema.objectId, record.id, selected?.relation.id ?? '',
    selected?.direction ?? 'from')
  const scope = { ...schema, kind: 'objects' as const }
  const action = useCrmAction(scope, () => setTarget(null), { basePath: `${crmProfilesBase(catalog)}`
    + `/objects/${encodeURIComponent(schema.objectId)}/records/${encodeURIComponent(record.id)}`, continuationPath: '/relations/continue' })
  const mapped = catalog.mapping
  const parentIds = [...mapped?.relations.legal_parent ?? [], ...mapped?.relations.physical_parent ?? []]
  const parentField = schema.fields.find((field) => field.relationId === selected?.relation.id
    || field.relationIds?.includes(selected?.relation.id ?? ''))
  const existingParent = parentField ? ClientRecordReferenceSchema.safeParse(record.values[parentField.key]) : null
  const chosen = ClientRecordReferenceSchema.safeParse(target)
  const isParent = Boolean(selected && parentIds.includes(selected.relation.id))
  const write = (operation: 'link' | 'unlink' | 'replace_parent', objectId: string, recordId: string) => {
    if (!selected) return
    void action.run({ method: 'post', path: '/relations', body: { authorityVersion: catalog.authorityVersion,
      schemaVersion: catalog.schemaVersion, relationId: selected.relation.id, direction: selected.direction,
      targetObjectId: objectId, targetRecordId: recordId, operation, confirmed: true,
      ...(operation === 'replace_parent' && existingParent?.success ? { displacedRecordId: existingParent.data.recordId } : {}) } })
  }
  const doorway = (role: 'affiliation' | 'location' | 'address' | 'financial_observation' | 'social', field: string,
    multiple = false) => mapped?.objects[role] ? <button className="admin-button admin-button-secondary" type="button"
    key={role} disabled={action.pending} onClick={() => setCreating({ objectId: mapped.objects[role]!, values: {
      [field]: multiple ? [{ objectId: schema.objectId, recordId: record.id, displayName: record.displayName }]
        : { objectId: schema.objectId, recordId: record.id, displayName: record.displayName },
    } })}>{t(`profiles.add.${role}`)}</button> : null
  return <div className="grid gap-4">
    <div className="flex flex-wrap gap-2">
      {schema.objectId === mapped?.objects.person ? doorway('affiliation', 'person')
        : schema.objectId === mapped?.objects.business ? <>{doorway('location', 'nessie_owned_by', true)}
          {doorway('affiliation', 'business')}</> : schema.objectId === mapped?.objects.location ? doorway('affiliation', 'location') : null}
      {[mapped?.objects.person, mapped?.objects.business, mapped?.objects.location].includes(schema.objectId)
        ? <>{doorway('address', 'entity')}{doorway('financial_observation', 'entity')}{doorway('social', 'entity')}</> : null}
    </div>
    {creating ? <CreateCrmRecordDialog kind="objects" initialValues={creating.values}
      scope={{ ...scope, objectId: creating.objectId }} onClose={() => setCreating(null)} /> : null}
    <CrmMutationFeedback action={action} />
    {selected ? <>
      <Select aria-label={t('profiles.relationship')} value={`${selected.relation.id}:${selected.direction}`}
        onChange={(event) => { setTarget(null); setPicker(null); setParams((previous) => {
          const next = new URLSearchParams(previous); next.set('relationship', event.target.value); return next
        }, { replace: true }) }}>
        {relations.map((item) => <option key={`${item.relation.id}:${item.direction}`} value={`${item.relation.id}:${item.direction}`}>
          {item.relation.label} · {t(item.direction === 'from' ? 'profiles.outgoing' : 'profiles.incoming')}
        </option>)}
      </Select>
      <QueryState errorLabel={t('fields.loadFailed')} loadingLabel={t('loading')} query={list.query}>
        {() => list.items.length ? <RowList label={t('profiles.relationships')}>
          {list.items.map((entry) => <Row key={entry.linkId} title={entry.displayName}
            href={crmRecordPath({ ...scope, objectId: entry.objectId }, entry.recordId)} trailing={
              <button className="admin-button admin-button-secondary admin-button-compact" disabled={action.pending}
                onClick={(event) => { event.preventDefault(); write('unlink', entry.objectId, entry.recordId) }} type="button">
                {t('profiles.unlink')}
              </button>} />)}
        </RowList> : <EmptyState>{t('profiles.noRelatedRecords')}</EmptyState>}
      </QueryState>
      <PaginationFooter canNext={list.canNext} canPrevious={list.canPrevious} label={list.label} page={list.page}
        pageCount={list.pageCount} pageSize={list.pageSize} onPageChange={list.onPageChange} onPageSizeChange={list.onPageSizeChange} />
      <CrmReferenceInput scope={scope} pickerId="relationship" targets={
        (selected.direction === 'from' ? selected.relation.toObjectId : selected.relation.fromObjectId)
          ? [(selected.direction === 'from' ? selected.relation.toObjectId : selected.relation.fromObjectId)!]
          : catalog.objects.map((object) => object.id)} value={target} onChange={setTarget} disabled={action.pending}
        open={picker === 'relationship'} onOpen={setPicker} />
      {isParent && existingParent?.success && chosen.success ? <Notice tone="warning">
        {t('profiles.replaceParentPreview', { previous: existingParent.data.displayName ?? t('profiles.linkedRecord'),
          next: chosen.data.displayName ?? t('profiles.linkedRecord') })}
      </Notice> : null}
      {chosen.success ? <button className="admin-button admin-button-primary justify-self-start" disabled={action.pending}
        onClick={() => write(isParent && existingParent?.success ? 'replace_parent' : 'link', chosen.data.objectId,
          chosen.data.recordId)} type="button">{t(isParent && existingParent?.success ? 'profiles.replaceParent' : 'profiles.link')}</button> : null}
    </> : <EmptyState>{t('profiles.noRelatedRecords')}</EmptyState>}
  </div>
}
