import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceCashReceiptDetail } from '@nessie/schemas/finance-cash'
import { cashErrorKey, submitCash } from '../../../../facades/finance-cash/api'
import { requestCashReceiptSuggestion, useCashReceiptCategory,
  useCashReceiptUploadSuggestion } from '../../../../facades/finance-cash/receipt-category'
import { cashReceiptCategoryModel, cashReceiptSuggestionDue } from '../../../../facades/finance-cash/receipt-category-model'
import { financeField } from '../../../../facades/finance-presentation'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { Section } from '../../../shared/PageBody'
import { FinanceFieldControl } from '../FinanceFieldControl'

/** How often another request's reading is checked for while it is still running. */
const READING_POLL_MS = 4_000
const secondary = 'admin-button admin-button-secondary'

export function CashReceiptCategory({ id, receipt, canUse, onSaved }: {
  id: string; receipt?: FinanceCashReceiptDetail; canUse: () => boolean; onSaved: () => void
}) {
  const { t, i18n } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const api = useApiClient()
  const open = useOpenRoute()
  const query = useCashReceiptCategory(id, receipt?.revision)
  const uploadSuggestion = useCashReceiptUploadSuggestion(id)
  const view = query.data
  const [requesting, setRequesting] = useState(false)
  const [requestedManually, setRequestedManually] = useState(false)
  const [requestFailure, setRequestFailure] = useState('')
  const [saveFailure, setSaveFailure] = useState('')
  const [choice, setChoice] = useState<string>()
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)
  // The page's short read lease replaces the data every few seconds; actions use the latest.
  const latest = useRef({ query, canUse })
  latest.current = { query, canUse }
  const uploadFinished = uploadSuggestion.dataUpdatedAt
  useEffect(() => {
    if (uploadFinished) latest.current.query.refetch()
  }, [uploadFinished])

  const request = useCallback(async (retry: boolean) => {
    setRequestedManually(true)
    setRequesting(true)
    setRequestFailure('')
    try {
      await requestCashReceiptSuggestion(api, id, retry, () => latest.current.query.canUse())
    } catch (error) {
      setRequestFailure(cashErrorKey(error))
    } finally {
      setRequesting(false)
      latest.current.query.refetch()
    }
  }, [api, id])

  const model = view && receipt ? cashReceiptCategoryModel(view, receipt, i18n.language, t) : null
  // Each poll starts a new read; the status keeps saying what the last one found meanwhile.
  const lastReading = useRef(false)
  if (model) lastReading.current = model.reading
  const waiting = Boolean(model?.reading) && !requesting
  useEffect(() => {
    if (!waiting) return
    const timer = window.setTimeout(() => latest.current.query.refetch(), READING_POLL_MS)
    return () => window.clearTimeout(timer)
  }, [waiting, view])

  const save = async (categoryId: string) => {
    if (!view || pending.current || !query.canUse()) return
    pending.current = true
    setSaving(true)
    setSaveFailure('')
    try {
      await submitCash(api, { action: 'categoriseReceipt', receiptId: id, expectedRevision: view.revision,
        categoryId: categoryId || null, entryId: view.entryId }, () => latest.current.canUse())
      setChoice(undefined)
      onSaved()
    } catch (error) {
      setSaveFailure(cashErrorKey(error))
      latest.current.query.refetch()
    } finally { pending.current = false; setSaving(false) }
  }

  if (!receipt) return null
  if (query.isError) return <Section title={t('cash.receiptCategory.title')}>
    <p role="alert">{t('cash.' + cashErrorKey(query.error))}</p>
    <button type="button" className={secondary + ' self-start'} onClick={query.refetch}>{t('cash.retry')}</button>
  </Section>
  if (!model) return view ? null : <Section title={t('cash.receiptCategory.title')}>
    <p role="status">{t(requesting || uploadSuggestion.isFetching || lastReading.current ? 'cash.receiptCategory.reading' : 'cash.loading')}</p>
  </Section>
  const reading = requesting || uploadSuggestion.isFetching || model.reading
  const failure = saveFailure || requestFailure || (!requestedManually && uploadSuggestion.isError
    ? cashErrorKey(uploadSuggestion.error) : '')
  const canSuggest = Boolean(view && cashReceiptSuggestionDue(view))
  const canRetry = model.retry || requestFailure === 'unavailable'
  const { picker, suggestion } = model
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (choice !== undefined) void save(choice)
  }
  return <Section title={model.title}>
    <div className="grid justify-items-start gap-2">
      {model.facts.map(fact => <p key={fact.label} className="break-words font-medium"><bdi>{fact.value}</bdi></p>)}
      {reading ? <p role="status">{t('cash.receiptCategory.reading')}</p> : <>
        {suggestion ? <div role="status" className="grid gap-1">
          <p className="break-words font-medium"><bdi>{suggestion.headline}</bdi></p>
          {suggestion.reason ? <p className="break-words text-sm text-[color:var(--tx2)]">
            <bdi>{suggestion.reason}</bdi></p> : null}
        </div> : null}
        {model.messages.map(message => <p key={message} role="status">{message}</p>)}
        {model.warnings.map(warning => <p key={warning} role="alert">{warning}</p>)}
      </>}
      {failure ? <p role="alert">{t('cash.' + failure)}</p> : null}
      {!reading && (canSuggest || canRetry) ? <p className="text-sm text-[color:var(--tx2)]">
        {t('cash.receiptCategory.readNotice')}</p> : null}
      {picker && choice !== undefined ? <form className="grid w-full max-w-md gap-3" onSubmit={submit}>
        <fieldset className="grid gap-3" disabled={saving}>
          <FinanceFieldControl change={(_, value) => setChoice(value)}
            field={financeField(picker.field.id, picker.field.label, choice, { control: picker.field.control,
              options: picker.field.options, required: picker.field.required, disabled: saving })} />
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="admin-button admin-button-primary"
              disabled={picker.field.required && !choice}>{picker.submitLabel}</button>
            <button type="button" className={secondary} onClick={() => setChoice(undefined)}>{common('cancel')}</button>
          </div>
        </fieldset>
      </form> : <div className="flex flex-wrap gap-2">
        {picker && suggestion && !reading ? <button type="button" disabled={saving}
          className="admin-button admin-button-primary admin-button-wrap"
          onClick={() => { void save(suggestion.category.id) }}>{suggestion.acceptLabel}</button> : null}
        {picker ? <button type="button" className={secondary} disabled={saving}
          onClick={() => { setSaveFailure(''); setChoice(picker.field.value) }}>{picker.openLabel}</button> : null}
        {!reading && canSuggest && !canRetry ? <button type="button" className={secondary}
          onClick={() => { if (query.canUse()) void request(false) }}>{t('cash.receiptCategory.suggest')}</button> : null}
        {!reading && canRetry ? <button type="button" className={secondary}
          onClick={() => { if (query.canUse()) void request(true) }}>{t('cash.receiptCategory.again')}</button> : null}
        {model.addCategories ? <button type="button" className={secondary}
          onClick={() => { if (query.canUse()) void open(financeSettingsPath('labels')) }}>
          {t('cash.receiptCategory.addCategories')}</button> : null}
      </div>}
    </div>
  </Section>
}
