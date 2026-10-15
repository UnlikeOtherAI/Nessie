import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { CommsCrmSuggestion } from '@nessie/schemas'
import { useCommsCrmSuggestionDecision,
  useCommsCrmSuggestionRetry } from '../../../facades/comms/crm-suggestions'
import { CommsCrmSuggestionTargetPicker,
  type CrmSuggestionTarget } from './CommsCrmSuggestionTargetPicker'

const visibleValues = (values: Record<string, unknown>) => Object.entries(values).flatMap(([key, value]) => {
  if (key === 'name') return []
  if (key === 'address' && value && typeof value === 'object' && !Array.isArray(value)) {
    const address = value as Record<string, unknown>
    const parts = ['line1', 'line2', 'city', 'region', 'postal', 'country']
      .map((field) => address[field]).filter((part): part is string => typeof part === 'string' && !!part)
    return parts.length ? [{ key, value: parts.join(', ') }] : []
  }
  return typeof value === 'string' || typeof value === 'number' ? [{ key, value: String(value) }] : []
})

const recordIdFrom = (value: string): string => {
  const trimmed = value.trim()
  if (!trimmed.includes('://') && !trimmed.startsWith('/')) return trimmed
  try {
    const url = new URL(trimmed, window.location.origin)
    return decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1) ?? '')
  } catch { return '' }
}

const recordHome = (kind: CommsCrmSuggestion['kind']): string =>
  kind === 'business' ? '/comms/businesses' : kind === 'location' ? '/comms/locations' : '/comms/customers'

/** One proposed CRM fact, kept beside the message or CC that supplied it. */
export const CommsCrmSuggestionCard = ({ conversationId, suggestion }: {
  conversationId: string
  suggestion: CommsCrmSuggestion
}) => {
  const { t } = useTranslation('comms')
  const action = useCommsCrmSuggestionDecision(conversationId)
  const retry = useCommsCrmSuggestionRetry(conversationId)
  const [error, setError] = useState(false)
  const [verifyError, setVerifyError] = useState(false)
  const [recordLink, setRecordLink] = useState('')
  const [target, setTarget] = useState<CrmSuggestionTarget | null>(null)
  const [confirmation, setConfirmation] = useState<{ message: string; continuation: string } | null>(
    suggestion.confirmation ?? null,
  )
  useEffect(() => {
    setConfirmation(suggestion.confirmation ?? null)
  }, [suggestion.confirmation])
  useEffect(() => {
    setError(false)
    setVerifyError(false)
  }, [suggestion.status])
  const [name, setName] = useState(suggestion.actionReason === 'needs_name'
    ? '' : suggestion.displayName)
  const [nameEdited, setNameEdited] = useState(false)
  useEffect(() => {
    if (!nameEdited) setName(suggestion.actionReason === 'needs_name' ? '' : suggestion.displayName)
  }, [nameEdited, suggestion.actionReason, suggestion.displayName])
  const busy = action.decide.isPending || action.confirm.isPending || action.reconcile.isPending
    || retry.isPending
  const decide = async (choice: 'create' | 'cancel' | 'always') => {
    setError(false)
    try {
      const result = await action.decide.mutateAsync({ id: suggestion.id, action: choice,
        ...(choice !== 'cancel' && suggestion.kind === 'person' ? { name: name.trim() } : {}),
        ...(choice === 'create' && suggestion.kind === 'contact_point' && target ? {
          target: { kind: target.kind, provider: target.provider,
            objectId: target.objectId, recordId: target.recordId },
        } : {}) })
      setConfirmation(result.state === 'confirmation'
        ? { message: result.message, continuation: result.continuation } : null)
    } catch { setError(true) }
  }
  const confirm = async () => {
    if (!confirmation) return
    setError(false)
    try {
      const result = await action.confirm.mutateAsync({ id: suggestion.id,
        continuation: confirmation.continuation })
      setConfirmation(result.state === 'confirmation'
        ? { message: result.message, continuation: result.continuation } : null)
    } catch { setError(true) }
  }
  const reconcile = async () => {
    setVerifyError(false)
    try {
      await action.reconcile.mutateAsync({ id: suggestion.id,
        recordId: recordIdFrom(recordLink) })
    } catch { setVerifyError(true) }
  }
  const facts = visibleValues(suggestion.values)
    .filter(({ value }) => value !== suggestion.displayName)
  const done = suggestion.status !== 'open'
  return (
    <section
      aria-label={t('crmSuggestions.card', { name: suggestion.displayName })}
      className="w-full rounded-xl border border-[color:var(--sep)] bg-[color:var(--main)] px-4 py-3 text-left shadow-sm"
      data-crm-suggestion={suggestion.id}
    >
      {suggestion.sourceKind === 'cc' ? (
        <p className="mb-1 text-xs text-[color:var(--tx3)]">{t('crmSuggestions.fromCc')}</p>
      ) : null}
      <p className="text-sm font-semibold text-[color:var(--tx)]">
        {suggestion.sourceKind === 'cc' && suggestion.actionReason === 'needs_name'
          ? t('crmSuggestions.ccPerson', { email: suggestion.sourceText })
          : suggestion.kind === 'person' && (suggestion.actionReason === 'identity_lookup_unavailable'
            || suggestion.actionReason === 'identity_in_progress')
            ? t('crmSuggestions.possiblePerson', { name: suggestion.displayName })
            : t(`crmSuggestions.kind.${suggestion.kind}`, { name: suggestion.displayName })}
      </p>
      {suggestion.companyName && !(suggestion.kind === 'contact_point'
        && suggestion.targetKind === 'business'
        && (suggestion.targetDisplayName || suggestion.targetRecordId)) ? (
        <p className="mt-1 text-sm text-[color:var(--tx2)]">
          {t('crmSuggestions.atBusiness', { name: suggestion.companyName })}
        </p>
      ) : null}
      {suggestion.kind === 'contact_point' && suggestion.targetKind
        && (suggestion.targetDisplayName || suggestion.targetRecordId) ? (
        <p className="mt-1 text-sm text-[color:var(--tx2)]">
          {t(`crmSuggestions.knownTarget.${suggestion.targetKind}`,
            { name: suggestion.targetDisplayName ?? suggestion.targetRecordId })}
        </p>
      ) : null}
      {facts.length ? (
        <dl className="mt-2 grid gap-1 text-xs text-[color:var(--tx2)]">
          {facts.map(({ key, value }) => (
            <div className="flex min-w-0 gap-1" key={key}>
              <dt className="shrink-0">{t(`crmSuggestions.field.${key}`,
                { defaultValue: key.replaceAll('_', ' ') })}:</dt>
              <dd className="min-w-0 break-all">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {suggestion.sourceKind === 'message' && suggestion.sourceText
        && suggestion.sourceText !== suggestion.displayName ? (
        <p className="mt-2 line-clamp-2 text-xs italic text-[color:var(--tx3)]">
          “{suggestion.sourceText}”
        </p>
      ) : null}
      {suggestion.status === 'unknown' ? (
        <div className="mt-3 grid gap-2 text-xs text-[color:var(--tx2)]">
          <p className="font-medium text-[color:var(--warning-text)]" role="alert">
            {t('crmSuggestions.outcomeUnknown')}
          </p>
          <Link className="text-[color:var(--lnk)] underline" to={recordHome(suggestion.kind)}>
            {t('crmSuggestions.openRecords')}
          </Link>
          <label className="block font-medium">
            {t('crmSuggestions.recordLinkLabel')}
            <input className="admin-input mt-1 w-full" disabled={busy} maxLength={1000}
              onChange={(event) => setRecordLink(event.target.value)} type="text" value={recordLink} />
          </label>
          <p>{t('crmSuggestions.recordLinkHelp')}</p>
          <button className="admin-button admin-button-secondary justify-self-start"
            disabled={busy || !recordIdFrom(recordLink) || recordIdFrom(recordLink).length > 200}
            onClick={() => void reconcile()} type="button">{t('crmSuggestions.verifyRecord')}</button>
          {verifyError ? <p className="text-[color:var(--danger-text)]" role="alert">
            {t('crmSuggestions.verifyFailed')}
          </p> : null}
        </div>
      ) : done ? (
        <p className="mt-3 text-xs font-medium text-[color:var(--tx2)]" role="status">
          {t(suggestion.status === 'created'
            ? suggestion.createdAutomatically ? 'crmSuggestions.createdAutomatically'
              : 'crmSuggestions.created'
            : 'crmSuggestions.cancelled')}
          {suggestion.autoCreateEnabled ? ` · ${t('crmSuggestions.alwaysOn')}` : ''}
        </p>
      ) : confirmation ? (
        <div className="mt-3 grid gap-2">
          <p className="text-sm text-[color:var(--tx)]" role="status">{confirmation.message}</p>
          <div className="flex flex-wrap gap-2">
            <button className="admin-button admin-button-primary" disabled={busy} onClick={() => void confirm()} type="button">
              {t('crmSuggestions.confirm')}
            </button>
            {suggestion.canCancel ? (
              <button className="admin-button admin-button-secondary" disabled={busy}
                onClick={() => void decide('cancel')} type="button">
                {t('crmSuggestions.cancel')}
              </button>
            ) : null}
          </div>
        </div>
      ) : suggestion.canAct ? (
        <div className="mt-3">
          {suggestion.kind === 'person' ? (
            <div className="mb-3">
              <label className="block text-xs font-medium text-[color:var(--tx2)]">
                {t('crmSuggestions.nameLabel')}
                <input className="admin-input mt-1 w-full" disabled={busy} maxLength={200}
                  onChange={(event) => { setName(event.target.value); setNameEdited(true) }}
                  type="text" value={name} />
              </label>
              {suggestion.actionReason === 'needs_name' ? (
                <p className="mt-1 text-xs text-[color:var(--tx3)]">{t('crmSuggestions.nameHelp')}</p>
              ) : null}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button className="admin-button admin-button-primary"
              disabled={busy || (suggestion.kind === 'person' && !name.trim())}
              onClick={() => void decide('create')} type="button">{t('crmSuggestions.create')}</button>
            {suggestion.canCancel ? (
              <button className="admin-button admin-button-secondary" disabled={busy}
                onClick={() => void decide('cancel')} type="button">{t('crmSuggestions.cancel')}</button>
            ) : null}
            {suggestion.canAlways ? (
              <button className="admin-button admin-button-secondary" disabled={busy}
                onClick={() => void decide('always')} type="button">{t('crmSuggestions.always')}</button>
            ) : null}
          </div>
          {suggestion.canAlways ? (
            <p className="mt-2 text-xs text-[color:var(--tx3)]">{t('crmSuggestions.alwaysHelp')}</p>
          ) : null}
        </div>
      ) : (
        <div className="mt-3 grid gap-2 text-xs text-[color:var(--tx3)]">
          <p>{t(`crmSuggestions.reason.${suggestion.actionReason ?? 'no_access'}`)}</p>
          {suggestion.actionReason === 'crm_not_configured' ? (
            <Link className="text-[color:var(--lnk)] underline" to="/comms/crm-settings">
              {t('crmSuggestions.setUp')}
            </Link>
          ) : null}
          {suggestion.actionReason === 'needs_target' ? (
            <>
              <CommsCrmSuggestionTargetPicker disabled={busy} onChange={setTarget}
                suggestionId={suggestion.id} value={target} />
              {target ? (
                <button className="admin-button admin-button-primary justify-self-start" disabled={busy}
                  onClick={() => void decide('create')} type="button">{t('crmSuggestions.create')}</button>
              ) : null}
            </>
          ) : null}
          {suggestion.actionReason === 'identity_lookup_unavailable' ? (
            <Link className="text-[color:var(--lnk)] underline" to="/comms/crm-settings">
              {t('crmSuggestions.checkSettings')}
            </Link>
          ) : null}
          {suggestion.actionReason === 'crm_changed'
            || suggestion.actionReason === 'identity_lookup_unavailable'
            || suggestion.actionReason === 'identity_in_progress' ? (
            <button className="admin-button admin-button-secondary justify-self-start" disabled={busy}
              onClick={() => retry.mutate({ messageId: suggestion.messageId })}
              type="button">{t('crmSuggestions.recheck')}</button>
          ) : null}
          {suggestion.canCancel ? (
            <button className="admin-button admin-button-secondary justify-self-start" disabled={busy}
              onClick={() => void decide('cancel')} type="button">{t('crmSuggestions.cancel')}</button>
          ) : null}
          {retry.isError ? <p className="text-[color:var(--danger-text)]" role="alert">
            {t('crmSuggestions.retryFailed')}
          </p> : null}
        </div>
      )}
      {error ? <p className="mt-2 text-xs text-[color:var(--danger-text)]" role="alert">
        {t('crmSuggestions.saveFailed')}
      </p> : null}
    </section>
  )
}
