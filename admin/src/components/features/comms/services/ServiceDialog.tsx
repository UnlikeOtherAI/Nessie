import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  COMMS_SERVICE_LIMITS,
  COMMS_SERVICE_RATE_CAPS,
  type CommsEndpointServiceInputBody,
  type CommsEndpointServiceRecord,
  type CommsServiceEffect,
  type CommsServiceIdentity,
} from '@nessie/schemas'

import { Switch } from '../../../primitives/Switch'
import { TabBar } from '../../../primitives/TabBar'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { Dialog } from '../../../shared/Dialog'
import { Disclosure } from '../../../shared/Disclosure'
import { FormField } from '../../../shared/FormField'
import { Input, Textarea } from '../../../shared/FormControls'
import { SaveStatus } from '../../../shared/SaveStatus'
import { useAutosave } from '../../../../hooks/useAutosave'
import { useRemoveCommsEndpointService, useSetCommsEndpointService } from '../../../../facades/comms/services'
import { ServiceCapabilityEditor } from './ServiceCapabilityEditor'
import { ServiceFieldsEditor } from './ServiceFieldsEditor'
import {
  checkServiceDraft, draftFromRecord, emptyServiceDraft, withEffect, type DraftIssue, type ServiceDraft,
} from './service-draft'
import { useServiceRefusal } from './service-refusal'

const EFFECTS: readonly CommsServiceEffect[] = ['read', 'act']
const IDENTITIES: readonly CommsServiceIdentity[] = ['sender', 'none']

type Endpoint = { id: string; provider: string }
/** Whether the viewer holds the channel's manager grant, which a service that runs without asking needs. */
type Authority = { canRunAutomatically: boolean }

const issueAt = (issues: DraftIssue[], at: DraftIssue['at']) => issues.find((issue) => issue.at === at)

/** The form itself, shared by Add and Edit; `onDraft` decides what a change does. */
const ServiceForm = ({ canRunAutomatically, draft, issues, onDraft, provider }: {
  canRunAutomatically: boolean
  draft: ServiceDraft
  issues: DraftIssue[]
  onDraft: (next: ServiceDraft, immediate: boolean) => void
  provider: string
}) => {
  const { t } = useTranslation('comms')
  const web = provider === 'web'
  const message = (at: DraftIssue['at']) => {
    const issue = issueAt(issues, at)
    return issue ? t(`services.issues.${at}.${issue.code}`) : undefined
  }
  const patch = (value: Partial<ServiceDraft>, immediate = false) => onDraft({ ...draft, ...value }, immediate)
  return (
    <div className="grid gap-5">
      <FormField error={message('name')} label={t('services.dialog.name')} required>
        <Input maxLength={COMMS_SERVICE_LIMITS.nameCharacters} onChange={(event) => patch({ name: event.target.value })}
          placeholder={t('services.dialog.namePlaceholder')} value={draft.name} />
      </FormField>
      <FormField error={message('procedure')} help={t('services.dialog.procedureHelp')}
        label={t('services.dialog.procedure')} required>
        <Textarea maxLength={COMMS_SERVICE_LIMITS.procedureCharacters} rows={4}
          onChange={(event) => patch({ procedure: event.target.value })}
          placeholder={t('services.dialog.procedurePlaceholder')} value={draft.procedure} />
      </FormField>
      <ServiceFieldsEditor fields={draft.fields} issues={issues} onChange={(fields) => patch({ fields })} />
      <ServiceCapabilityEditor draft={draft} issue={issueAt(issues, 'capability')}
        onChange={(value) => patch(value, 'kind' in value || 'instanceId' in value || 'accountId' in value
          || 'toolNames' in value || 'operations' in value)} />
      <div className="grid gap-2">
        <span className="form-field-label">{t('services.dialog.effect')}</span>
        <TabBar ariaLabel={t('services.dialog.effect')} role="radiogroup" touchTarget value={draft.effect}
          items={EFFECTS.map((effect) => ({ label: t(`services.effect.${effect}`), value: effect }))}
          onChange={(effect) => onDraft(withEffect(draft, effect, canRunAutomatically), true)} />
      </div>
      <div className="grid gap-2">
        <span className="form-field-label">{t('services.dialog.identity')}</span>
        <TabBar ariaLabel={t('services.dialog.identity')} role="radiogroup" touchTarget value={draft.identity}
          items={IDENTITIES.map((identity) => ({
            disabled: web && identity === 'sender', label: t(`services.identity.${identity}`), value: identity,
          }))}
          onChange={(identity) => patch({ identity }, true)} />
        <p className="text-xs text-[color:var(--tx3)]">
          {web ? t('services.dialog.webSender') : t(`services.dialog.identityHelp.${draft.identity}`)}
        </p>
        {message('identity') ? <p className="text-xs text-[color:var(--danger-text)]">{message('identity')}</p> : null}
      </div>
      <div className="grid gap-1">
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-[color:var(--tx)]">{t('services.dialog.approval')}</span>
          <Switch checked={draft.approval === 'ask'} label={t('services.dialog.approval')}
            disabled={!canRunAutomatically && draft.approval === 'ask'}
            onChange={(ask) => patch({ approval: ask ? 'ask' : 'automatic', approvalChosen: true }, true)} />
        </div>
        <p className="text-xs text-[color:var(--tx3)]">{t(`services.dialog.approvalHelp.${draft.approval}`)}</p>
        {canRunAutomatically ? null : (
          <p className="text-xs text-[color:var(--tx3)]">{t('services.dialog.approvalManagerOnly')}</p>
        )}
      </div>
      <Disclosure data-testid="service-limits" label={t('services.dialog.more')}
        summary={t('services.dialog.limitsSummary', { customer: draft.perCustomerPerDay, channel: draft.perEndpointPerHour })}>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label={t('services.dialog.perCustomerPerDay')}>
            <Input inputMode="numeric" onChange={(event) => patch({ perCustomerPerDay: event.target.value })}
              value={draft.perCustomerPerDay} />
          </FormField>
          <FormField label={t('services.dialog.perEndpointPerHour')}>
            <Input inputMode="numeric" onChange={(event) => patch({ perEndpointPerHour: event.target.value })}
              value={draft.perEndpointPerHour} />
          </FormField>
        </div>
        <p className={`text-xs ${message('limits') ? 'text-[color:var(--danger-text)]' : 'text-[color:var(--tx3)]'}`}>
          {message('limits') ?? t('services.dialog.limitsHelp', { customer: COMMS_SERVICE_RATE_CAPS.perCustomerPerDay,
            channel: COMMS_SERVICE_RATE_CAPS.perEndpointPerHour })}
        </p>
      </Disclosure>
      {message('form') ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{message('form')}</p> : null}
    </div>
  )
}

/** Adding: nothing exists until Add is pressed, so the one button is named for what it does. */
const AddServiceDialog = ({ canRunAutomatically, endpoint, onClose }: Authority & {
  endpoint: Endpoint; onClose: () => void
}) => {
  const { t } = useTranslation('comms')
  const save = useSetCommsEndpointService(endpoint.id)
  const refusal = useServiceRefusal()
  const [draft, setDraft] = useState(() => emptyServiceDraft(endpoint.provider, canRunAutomatically))
  const [issues, setIssues] = useState<DraftIssue[]>([])
  const [tried, setTried] = useState(false)
  const [error, setError] = useState('')
  const onDraft = (next: ServiceDraft) => {
    setDraft(next)
    if (tried) { const check = checkServiceDraft(next, endpoint.provider); setIssues(check.ok ? [] : check.issues) }
  }
  const add = async () => {
    setTried(true)
    setError('')
    const check = checkServiceDraft(draft, endpoint.provider)
    if (!check.ok) { setIssues(check.issues); return }
    try {
      await save.mutateAsync({ serviceId: globalThis.crypto.randomUUID(), input: check.input })
      onClose()
    } catch (cause) { setError(refusal(cause)) }
  }
  return (
    <Dialog dismissDisabled={save.isPending} onClose={onClose} open size="lg" title={t('services.dialog.addTitle')}
      footer={(
        <div className="flex flex-wrap items-center justify-end gap-2 pt-3">
          {error ? <p className="mr-auto text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
          <button className="admin-button admin-button-secondary" disabled={save.isPending} onClick={onClose}
            type="button">{t('services.dialog.cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={save.isPending} onClick={() => void add()}
            type="button">{save.isPending ? t('services.dialog.creating') : t('services.dialog.create')}</button>
        </div>
      )}>
      <ServiceForm canRunAutomatically={canRunAutomatically} draft={draft} issues={issues} onDraft={onDraft}
          provider={endpoint.provider} />
    </Dialog>
  )
}

/**
 * Editing: every change is saved as it is made, held while it breaks a rule
 * the form shows, and each save is a new revision of the service.
 */
const EditServiceDialog = ({ canRunAutomatically, endpoint, onClose, service }: Authority & {
  endpoint: Endpoint; onClose: () => void; service: CommsEndpointServiceRecord
}) => {
  const { t } = useTranslation('comms')
  const save = useSetCommsEndpointService(endpoint.id)
  const remove = useRemoveCommsEndpointService(endpoint.id)
  const refusal = useServiceRefusal()
  const [draft, setDraft] = useState(() => draftFromRecord(service))
  const [issues, setIssues] = useState<DraftIssue[]>([])
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const autosave = useAutosave<{ input: CommsEndpointServiceInputBody }>(
    ({ input }) => save.mutateAsync({ serviceId: service.id, input }),
    (_patch, cause) => setError(refusal(cause)),
  )
  const onDraft = (next: ServiceDraft, immediate: boolean) => {
    setDraft(next)
    setError('')
    const check = checkServiceDraft(next, endpoint.provider)
    setIssues(check.ok ? [] : check.issues)
    if (!check.ok) return
    if (immediate) autosave.save({ input: check.input })
    else autosave.saveAfterRest({ input: check.input })
  }
  const close = () => { autosave.flush(); onClose() }
  const removeService = async () => {
    setError('')
    try {
      await remove.mutateAsync(service.id)
      setConfirming(false)
      onClose()
    } catch (cause) {
      setConfirming(false)
      setError(refusal(cause))
    }
  }
  return (
    <>
      <Dialog onClose={close} open size="lg" title={t('services.dialog.editTitle', { name: service.name })}
        footer={(
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
            <button className="admin-button admin-button-secondary" disabled={remove.isPending}
              onClick={() => setConfirming(true)} type="button">{t('services.dialog.remove')}</button>
            <SaveStatus error={error || undefined} onRetry={autosave.retry} state={error ? 'failed' : autosave.state} />
          </div>
        )}>
        <ServiceForm canRunAutomatically={canRunAutomatically} draft={draft} issues={issues} onDraft={onDraft}
          provider={endpoint.provider} />
      </Dialog>
      <ConfirmDialog blocking body={t('services.dialog.removeBody')} cancelLabel={t('services.dialog.cancel')}
        confirmLabel={t('services.dialog.remove')} destructive onCancel={() => setConfirming(false)}
        onConfirm={() => void removeService()} open={confirming} pending={remove.isPending}
        title={t('services.dialog.removeTitle', { name: service.name })} />
    </>
  )
}

export const ServiceDialog = ({ canRunAutomatically, endpoint, onClose, service }: Authority & {
  endpoint: Endpoint
  onClose: () => void
  /** Null adds a new service. */
  service: CommsEndpointServiceRecord | null
}) => service
  ? <EditServiceDialog canRunAutomatically={canRunAutomatically} endpoint={endpoint} onClose={onClose}
    service={service} />
  : <AddServiceDialog canRunAutomatically={canRunAutomatically} endpoint={endpoint} onClose={onClose} />
