import type { TFunction } from 'i18next'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { CommsContactSummary, CommsCrmSuggestion } from '@nessie/schemas'
import { useCommsCrmSuggestionDecision,
  useCommsCrmSuggestionRetry } from '../../../facades/comms/crm-suggestions'
import { Icon, type IconName } from '../../primitives/icons'
import { Input } from '../../shared/FormControls'
import { CommsCrmSuggestionTargetPicker,
  type CrmSuggestionTarget } from './CommsCrmSuggestionTargetPicker'

type Translate = TFunction<'comms'>
type Detail = 'phone' | 'email' | 'other'

const detailOf = (suggestion: CommsCrmSuggestion): Detail =>
  typeof suggestion.values.phone === 'string' ? 'phone'
    : typeof suggestion.values.email === 'string' ? 'email' : 'other'

const markOf = (suggestion: CommsCrmSuggestion): IconName =>
  suggestion.kind === 'person' ? 'person'
    : suggestion.kind === 'business' ? 'organisation'
      : suggestion.kind === 'location' ? 'home'
        : detailOf(suggestion) === 'email' ? 'mail' : 'phone'

/** Where to look for a record whose creation was not confirmed: a person is searched for in People. */
const recordHome = (suggestion: CommsCrmSuggestion): string =>
  suggestion.kind === 'business' ? '/comms/businesses' : suggestion.kind === 'location' ? '/comms/locations'
    : `/comms/customers?${new URLSearchParams({ view: 'people', q: suggestion.displayName })}`

/** What the row says the detail is, after its name: "new person at Harbour Holdings". */
const describe = (t: Translate, suggestion: CommsCrmSuggestion): string => {
  const company = suggestion.companyName
  if (suggestion.kind === 'person') {
    if (suggestion.sourceKind === 'cc') return t('crmSuggestions.describe.cc')
    if (suggestion.actionReason === 'identity_lookup_unavailable'
      || suggestion.actionReason === 'identity_in_progress') return t('crmSuggestions.describe.possiblePerson')
    return company ? t('crmSuggestions.describe.personAt', { company }) : t('crmSuggestions.describe.person')
  }
  if (suggestion.kind === 'business') return t('crmSuggestions.describe.business')
  if (suggestion.kind === 'location') {
    return company ? t('crmSuggestions.describe.locationFor', { company }) : t('crmSuggestions.describe.location')
  }
  const detail = detailOf(suggestion)
  const owner = suggestion.targetKind ? suggestion.targetDisplayName : null
  if (owner) {
    return detail === 'phone' ? t('crmSuggestions.describe.ownerPhone', { name: owner })
      : detail === 'email' ? t('crmSuggestions.describe.ownerEmail', { name: owner })
        : t('crmSuggestions.describe.ownerOther', { name: owner })
  }
  if (suggestion.actionReason === 'needs_target') {
    return detail === 'phone' ? t('crmSuggestions.describe.whosePhone')
      : detail === 'email' ? t('crmSuggestions.describe.whoseEmail') : t('crmSuggestions.describe.whoseOther')
  }
  return detail === 'phone' ? t('crmSuggestions.describe.newPhone')
    : detail === 'email' ? t('crmSuggestions.describe.newEmail') : t('crmSuggestions.describe.newOther')
}

/** The one muted sentence a row shows in place of Add when it cannot be added. */
const blocked = (t: Translate, reason: CommsCrmSuggestion['actionReason']): string =>
  reason === 'crm_not_configured' ? t('crmSuggestions.reason.crmNotConfigured')
    : reason === 'unsupported' ? t('crmSuggestions.reason.unsupported')
      : reason === 'confirmation_pending' ? t('crmSuggestions.reason.confirmationPending')
        : reason === 'crm_changed' ? t('crmSuggestions.reason.crmChanged')
          : reason === 'identity_lookup_unavailable' ? t('crmSuggestions.reason.lookupUnavailable')
            : reason === 'identity_in_progress' ? t('crmSuggestions.reason.inProgress')
              : t('crmSuggestions.reason.noAccess')

const RECHECK = new Set<CommsCrmSuggestion['actionReason']>(['crm_changed',
  'identity_lookup_unavailable', 'identity_in_progress'])

/** One detail found in a message: what it is, and the one press that settles it. */
const CommsCrmSuggestionRow = ({ contact, conversationId, suggestion }: {
  contact: CommsContactSummary | null
  conversationId: string
  suggestion: CommsCrmSuggestion
}) => {
  const { t } = useTranslation('comms')
  const action = useCommsCrmSuggestionDecision(conversationId)
  const retry = useCommsCrmSuggestionRetry(conversationId)
  const [error, setError] = useState(false)
  const [confirmation, setConfirmation] = useState(suggestion.confirmation ?? null)
  useEffect(() => { setConfirmation(suggestion.confirmation ?? null) }, [suggestion.confirmation])
  useEffect(() => { setError(false) }, [suggestion.status])
  const needsName = suggestion.actionReason === 'needs_name'
  const [name, setName] = useState('')
  const busy = action.decide.isPending || action.confirm.isPending || retry.isPending
  const decide = async (choice: 'create' | 'cancel', target?: CrmSuggestionTarget) => {
    setError(false)
    try {
      const result = await action.decide.mutateAsync({ id: suggestion.id, action: choice,
        ...(choice === 'create' && suggestion.kind === 'person'
          ? { name: needsName ? name.trim() : suggestion.displayName } : {}),
        ...(target ? { target: { kind: target.kind, provider: target.provider,
          objectId: target.objectId, recordId: target.recordId } } : {}) })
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
  const label = suggestion.displayName
  const dismiss = suggestion.canCancel ? (
    <button aria-label={t('crmSuggestions.dismiss', { name: label })}
      className="comms-icon-button pointer-coarse:min-h-11 pointer-coarse:min-w-11" disabled={busy}
      onClick={() => void decide('cancel')} title={t('crmSuggestions.dismiss', { name: label })} type="button">
      <Icon name="x" />
    </button>
  ) : null
  const mark = <Icon className="text-[color:var(--tx3)]" name={markOf(suggestion)} />
  const failure = error || retry.isError ? (
    <p className="order-last basis-full pl-6 text-xs text-[color:var(--danger-text)]" role="alert">
      {error ? t('crmSuggestions.saveFailed') : t('crmSuggestions.retryFailed')}
    </p>
  ) : null
  /**
   * A row is its sentence with its answer beside it: Add, a name to type,
   * owners to choose, or why it cannot be added. In a narrow block a wide
   * answer moves to a second line under the sentence and × stays on the first,
   * so a row is at most two lines on a phone.
   */
  const row = ({ text, actions, wide, plain }: {
    text: ReactNode; actions?: ReactNode; wide?: ReactNode; plain?: string
  }) => (
    <li aria-label={label} className="flex flex-wrap items-center gap-x-2 gap-y-1.5 py-2" data-crm-suggestion={suggestion.id}>
      {mark}
      <span className={`min-w-0 flex-1 basis-0 break-words text-sm @md:basis-48 ${wide
        ? 'line-clamp-1 @md:line-clamp-2' : 'line-clamp-2'}`} title={plain}>
        {text}
      </span>
      {wide ? (
        <span className="order-last flex basis-full flex-wrap items-center justify-end gap-1.5 @md:order-none @md:ml-auto @md:basis-auto">
          {wide}
        </span>
      ) : null}
      {actions || dismiss ? <span className="flex shrink-0 items-center gap-1.5">{actions}{dismiss}</span> : null}
      {failure}
    </li>
  )
  const named = (detail: string) => ({
    plain: `${label} · ${detail}`,
    text: <><span className="font-medium text-[color:var(--tx)]">{label}</span>
      <span className="text-[color:var(--tx2)]"> · {detail}</span></>,
  })
  const addButton = (
    <button className="admin-button admin-button-secondary admin-button-compact"
      disabled={busy || (needsName && !name.trim())} onClick={() => void decide('create')} type="button">
      {t('crmSuggestions.add')}
    </button>
  )

  if (suggestion.status === 'created') {
    return (
      <li className="flex items-center gap-2 py-2 text-sm text-[color:var(--tx3)]" data-crm-suggestion={suggestion.id}
        role="status">
        {mark}<span className="min-w-0 break-words">{t('crmSuggestions.added', { name: label })}</span>
      </li>
    )
  }
  if (suggestion.status === 'unknown') {
    const sentence = t('crmSuggestions.notConfirmed', { name: label })
    return row({ plain: sentence, text: <span className="text-[color:var(--tx2)]">{sentence}</span>, actions: (
      <Link className="admin-button admin-button-secondary admin-button-compact" to={recordHome(suggestion)}>
        {t(suggestion.kind === 'business' || suggestion.kind === 'location'
          ? 'crmSuggestions.openRecords' : 'crmSuggestions.findPerson')}
      </Link>
    ) })
  }
  if (confirmation) {
    // The provider's own sentence is what the person agrees to, so it is never cut short.
    return (
      <li aria-label={label} className="grid gap-1.5 py-2" data-crm-suggestion={suggestion.id}>
        <span className="flex min-w-0 items-center gap-2 text-sm">
          {mark}
          <span className="min-w-0 flex-1 break-words text-[color:var(--tx)]" role="status">{confirmation.message}</span>
          <span className="flex shrink-0 items-center gap-1.5">
            <button className="admin-button admin-button-primary admin-button-compact" disabled={busy}
              onClick={() => void confirm()} type="button">{t('crmSuggestions.confirm')}</button>
            {dismiss}
          </span>
        </span>
        {failure}
      </li>
    )
  }
  const sentence = named(describe(t, suggestion))
  if (suggestion.canAct && needsName) {
    return row({ ...sentence, wide: <>
      <label className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-[color:var(--tx2)] @md:flex-none">
        {t('crmSuggestions.nameLabel')}
        <Input className="min-w-0 flex-1 @md:w-40 @md:flex-none" disabled={busy} maxLength={200}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && name.trim()) void decide('create') }}
          size="compact" type="text" value={name} />
      </label>
      {addButton}
    </> })
  }
  if (suggestion.canAct) return row({ ...sentence, actions: addButton })
  if (suggestion.actionReason === 'needs_target') {
    const value = suggestion.displayName
    const detail = detailOf(suggestion)
    return row({ ...sentence, wide: (
      <CommsCrmSuggestionTargetPicker contact={contact} disabled={busy}
        onChoose={(target) => void decide('create', target)}
        pickerTitle={detail === 'phone' ? t('crmSuggestions.whose.phone', { value })
          : detail === 'email' ? t('crmSuggestions.whose.email', { value }) : t('crmSuggestions.whose.other', { value })}
        suggestion={suggestion} />
    ) })
  }
  const reason = blocked(t, suggestion.actionReason)
  return row({ ...sentence, wide: <>
    {suggestion.actionReason === 'crm_not_configured' ? (
      <Link className="text-xs text-[color:var(--lnk)] underline" to="/admin/apps/deep-crm">{reason}</Link>
    ) : <span className="text-xs text-[color:var(--tx3)]">{reason}</span>}
    {RECHECK.has(suggestion.actionReason) ? (
      <button className="admin-button admin-button-secondary admin-button-compact" disabled={busy}
        onClick={() => retry.mutate({ messageId: suggestion.messageId })} type="button">
        {t('crmSuggestions.recheck')}
      </button>
    ) : null}
  </> })
}

/**
 * The details found in one message (docs/plans/2026-10-15-clients-ui-simplification.md
 * §2): one compact block under it, a row per detail, each settled in one press.
 * A dismissed detail leaves; an added one stays as one muted line. Once every
 * detail is settled the block folds to one line saying what happened — "6
 * details added" — with Show to unfold it, so a settled message is quiet.
 */
export const CommsCrmSuggestionCard = ({ contact, conversationId, suggestions }: {
  contact: CommsContactSummary | null
  conversationId: string
  suggestions: CommsCrmSuggestion[]
}) => {
  const { t } = useTranslation('comms')
  const [shown, setShown] = useState(false)
  const rows = suggestions.filter((suggestion) => suggestion.status !== 'cancelled')
  if (!rows.length) return null
  const added = suggestions.filter((suggestion) => suggestion.status === 'created').length
  const dismissed = suggestions.length - rows.length
  const settled = added + dismissed === suggestions.length
  const toggle = (
    <button aria-expanded={shown} className="text-[color:var(--lnk)] hover:underline pointer-coarse:min-h-11"
      onClick={() => setShown((value) => !value)} type="button">
      {shown ? t('crmSuggestions.hide') : t('crmSuggestions.show')}
    </button>
  )
  if (settled && !shown) {
    return (
      <section aria-label={t('crmSuggestions.found')}
        className="flex flex-wrap items-center gap-x-1.5 px-1 text-xs text-[color:var(--tx3)]">
        <span>
          {dismissed
            ? `${t('crmSuggestions.folded.added', { count: added })} · ${t('crmSuggestions.folded.notAdded', { count: dismissed })}`
            : t('crmSuggestions.folded.details', { count: added })}
        </span>
        <span aria-hidden="true">·</span>
        {toggle}
      </section>
    )
  }
  return (
    <section aria-label={t('crmSuggestions.found')}
      className="w-full rounded-xl border border-[color:var(--sep)] bg-[color:var(--main)] px-3 pb-1 pt-2 text-left">
      <div className="flex items-center justify-between gap-2 text-xs">
        <h3 className="text-xs font-medium text-[color:var(--tx3)]">{t('crmSuggestions.found')}</h3>
        {settled ? toggle : null}
      </div>
      <ul className="@container divide-y divide-[color:var(--sep)]">
        {rows.map((suggestion) => (
          <CommsCrmSuggestionRow contact={contact} conversationId={conversationId} key={suggestion.id}
            suggestion={suggestion} />
        ))}
      </ul>
    </section>
  )
}
