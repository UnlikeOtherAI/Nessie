import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { CrmMutationResultSchema, CrmRecordDetailSchema, type CrmObject, type CrmRecord } from '@nessie/schemas'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { crmScopeBase, useCrmAction, useCrmIdentity } from '../../../../facades/comms-crm/records'
import { Dialog } from '../../../shared/Dialog'
import { Notice } from '../../../primitives/Notice'
import { CrmMutationFeedback } from './CrmMutationFeedback'

const Pending = z.object({ operation: z.enum(['delete', 'restore']),
  result: CrmMutationResultSchema.nullable() })
const load = (key: string) => {
  try { return Pending.parse(JSON.parse(sessionStorage.getItem(key) ?? 'null')) }
  catch { return null }
}

/** Only an exact native read resolves a lost response. No mutation is replayed to discover its outcome. */
export const CrmRecordLifecycle = ({ schema, record, open, onClose }: {
  schema: CrmObject; record: CrmRecord; open: boolean; onClose: () => void
}) => {
  const { t } = useTranslation('commsCrm')
  const identity = useCrmIdentity()
  const api = useApiClient()
  const key = `crm-lifecycle:${identity}:${schema.provider}:${schema.teamId}:${schema.authorityId}:${schema.authorityBinding ?? ''}:${schema.objectId}:${record.id}`
  const [pending, setPending] = useState(() => load(key))
  const [resuming, setResuming] = useState(false)
  const [checking, setChecking] = useState(false)
  const [notice, setNotice] = useState('')
  const save = (value: z.infer<typeof Pending> | null) => {
    try {
      if (value) sessionStorage.setItem(key, JSON.stringify(value))
      else sessionStorage.removeItem(key)
      setPending(value)
      return true
    } catch { setNotice('storageFailed'); return false }
  }
  const close = () => { setResuming(false); onClose() }
  const operation = pending?.operation ?? (record.deletedAt ? 'restore' : 'delete')
  const action = useCrmAction(schema, () => { save(null); close() }, {
    recovered: pending?.result,
    skipRefetchRecordId: operation === 'delete' ? record.id : undefined,
    onRefused: failure => {
      if (['CRM_UNAUTHORIZED', 'CRM_RECORD_CHANGED', 'CRM_AUTHORITY_CHANGED', 'CRM_SCHEMA_CHANGED',
        'CRM_DELETE_RESTRICTED', 'CRM_RESTORE_CONFLICT', 'CRM_DUPLICATE_FOUND', 'CRM_RECORD_NOT_FOUND',
        'CRM_CONFIRMATION_INVALID'].includes(failure.code ?? '')) save(null)
    },
  })
  const dispatch = async (confirm = false) => {
    if (!schema.authorityBinding) { setNotice('readFailed'); return }
    const continuation = action.result?.state === 'confirmation' ? action.result.continuation : null
    if (confirm && !continuation) return
    // Persist the uncertain state before sending, including when a confirmation response may be lost.
    if (!save({ operation, result: null })) return
    const result = await action.run(confirm ? { method: 'post', path: '/continue',
      body: { continuation, confirmed: true } } : { method: 'post',
      path: `/records/${encodeURIComponent(record.id)}/${operation}`,
      body: { authorityVersion: schema.authorityVersion, schemaVersion: schema.schemaVersion,
        version: record.version, confirmed: true } })
    if (result && result.state !== 'done') save({ operation, result })
  }
  const reconcile = async () => {
    setChecking(true); setNotice('')
    try {
      const current = CrmRecordDetailSchema.parse(await api.get(
        `${crmScopeBase(schema)}/records/${encodeURIComponent(record.id)}?includeDeleted=true`))
      if (current.record.id !== record.id || current.schema.objectId !== schema.objectId
        || current.schema.provider !== schema.provider || current.schema.teamId !== schema.teamId
        || current.schema.authorityId !== schema.authorityId
        || current.schema.authorityBinding !== schema.authorityBinding)
        throw new Error('Different record authority')
      if (Boolean(current.record.deletedAt) === (operation === 'delete')) {
        save(null); action.dismiss(); close()
      } else setNotice(pending?.result?.state === 'approval_required' ? 'approvalUnchanged' : 'stillUnknown')
      await action.refresh()
    } catch { setNotice('readFailed') }
    finally { setChecking(false) }
  }
  const uncertain = Boolean(pending && !pending.result)
  const waiting = pending?.result?.state === 'approval_required'
  return <>
    {pending && !open && !resuming ? <Notice tone="warning">
      <p>{t(uncertain ? 'recordLifecycle.unknown' : pending.result?.state === 'approval_required'
        ? 'recordLifecycle.approvalPending' : 'recordLifecycle.pending')}</p>
      <button type="button" className="admin-button admin-button-secondary mt-3"
        onClick={() => setResuming(true)}>{t('recordLifecycle.resume')}</button>
    </Notice> : null}
    {open || resuming ? <Dialog open onClose={close} dismissDisabled={action.pending || checking}
      title={t(`recordLifecycle.${operation}Title`, { name: record.displayName })}>
      <div className="grid gap-4">
        <p className="text-sm text-[color:var(--tx2)]">{t(`recordLifecycle.${operation}Help`)}</p>
        {uncertain && !action.pending ? <Notice tone="warning">{t('recordLifecycle.unknown')}</Notice> : null}
        {notice ? <Notice role="alert" tone="warning">{t(`recordLifecycle.${notice}`)}</Notice> : null}
        <CrmMutationFeedback action={action} approvalLabel={t('recordLifecycle.approvalBlocked')}
          dismissLabel={t('recordLifecycle.close')} onConfirm={() => void dispatch(true)}
          onDismiss={close} showSaved={false} />
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="admin-button admin-button-secondary" disabled={action.pending || checking}
            onClick={close}>{t(pending ? 'recordLifecycle.close' : 'fields.cancel')}</button>
          {uncertain || waiting ? <button type="button" className="admin-button admin-button-primary"
            disabled={action.pending || checking} onClick={() => void reconcile()}>{t('recordLifecycle.check')}</button>
            : action.result?.state !== 'confirmation' ? <button type="button"
              className="admin-button admin-button-primary"
              disabled={action.pending || !record.version} onClick={() => void dispatch()}>
              {t(`recordLifecycle.${operation}`)}</button> : null}
        </div>
      </div>
    </Dialog> : null}
  </>
}
