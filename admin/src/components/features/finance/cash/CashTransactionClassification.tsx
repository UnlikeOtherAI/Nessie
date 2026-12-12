import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { submitCashClassification, useCashClassification } from '../../../../facades/finance-cash/classification-api'
import { classificationCommand, classificationDraft, classificationEditorModel, classificationGroups,
  type ClassificationDraft } from '../../../../facades/finance-cash/classification-model'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import type { FinanceFactGroup } from '../../../../lib/interface/catalogue.generated'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { Section } from '../../../shared/PageBody'

const secondary = 'admin-button admin-button-secondary'

function ClassificationFacts({ facts }: { facts: FinanceFactGroup['facts'] }) {
  return <dl className="grid gap-2">{facts.map(({ label, value }, index) => <div key={index}
    className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
    <dt className="text-[color:var(--tx2)]"><bdi>{label}</bdi></dt><dd className="break-words"><bdi>{value}</bdi></dd>
  </div>)}</dl>
}

export function CashTransactionClassification({ entryId }: { entryId: string }) {
  const admission = useFinancePageAdmission()
  return <CashClassificationPanel key={admission.identity + ':' + entryId} entryId={entryId} />
}

function CashClassificationPanel({ entryId }: { entryId: string }) {
  const { t, i18n } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const api = useApiClient()
  const [history, setHistory] = useState<number[] | null>(null)
  const query = useCashClassification(entryId, history?.at(-1))
  const [draft, setDraft] = useState<ClassificationDraft | null>(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const nextRowId = useRef(0)
  const data = query.data
  const canEdit = () => Boolean(data?.write && query.canUse())
  const closeEditor = () => { setDraft(null); setError('') }
  const reload = () => { closeEditor(); query.refetch() }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!data || !draft || pending.current || !canEdit()) return
    const checked = classificationCommand(data, draft)
    if (checked.error) { setError(checked.error); return }
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await submitCashClassification(api, entryId, checked.command, canEdit)
      closeEditor()
      setSaved(true)
      query.refetch()
    } catch (failure) {
      const code = cashErrorKey(failure)
      setError(code === 'conflict' ? 'cashLabels.classificationConflict' : 'cash.' + code)
    } finally { pending.current = false; setBusy(false) }
  }

  if (query.isError) return <Section title={t('cashLabels.classification')}>
    <p role="alert">{t('cash.' + cashErrorKey(query.error))}</p>
    <button className={secondary} type="button" onClick={reload}>{t('cash.retry')}</button>
  </Section>
  if (!data) return <p role="status">{t('cash.loading')}</p>
  const [current, ...previous] = classificationGroups(data, i18n.language, t)
  const usableLabels = data.labels.some(label => !label.archived && (label.group === 'tag' || !data.transfer))
  const canStart = data.write && (usableLabels || Boolean(data.current?.splits.length || data.current?.tags.length))
  const actions = <>
    {history === null && !draft && canStart ? <button className={secondary} type="button" disabled={!canEdit()}
      onClick={() => {
        nextRowId.current = data.current?.splits.length ?? 0
        setDraft(classificationDraft(data)); setSaved(false)
      }}>{t('cashLabels.edit')}</button> : null}
    {history === null && !draft && data.history.length ? <button className={secondary} type="button"
      onClick={() => setHistory([])}>{t('cashLabels.history')}</button> : null}
    {history !== null ? <button className={secondary} type="button" onClick={() => setHistory(null)}>{t('cashLabels.backToCurrent')}</button> : null}
  </>
  return <Section title={t(history !== null ? 'cashLabels.history' : 'cashLabels.classification')} actions={actions}>
    {history !== null ? <>
      {previous.map(group => <section key={group.id} className="grid gap-2 border-b border-[color:var(--sep)] pb-3">
        <h3 className="font-medium">{group.title}</h3><ClassificationFacts facts={group.facts} />
      </section>)}
      <div className="flex gap-2">
        {history.length ? <button className={secondary} type="button"
          onClick={() => setHistory(history.slice(0, -1))}>{t('cashLabels.newer')}</button> : null}
        {data.nextBefore !== null ? <button className={secondary} type="button"
          onClick={() => setHistory([...history, data.nextBefore!])}>{t('cashLabels.older')}</button> : null}
      </div>
    </> : draft && data.write ? (() => {
      const model = classificationEditorModel(data, draft, t)
      const change = (next: ClassificationDraft) => { setDraft(next); setError('') }
      const changeSplit = (id: number, key: 'amount' | 'categoryId', value: string) => change({
        ...draft, splits: draft.splits.map(part => part.id === id ? { ...part, [key]: value } : part),
      })
      return <form onSubmit={event => void submit(event)}>
        <fieldset className="grid min-w-0 gap-3" disabled={busy}>
          {model.rows.map(row => <div key={row.id} className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <FormField label={row.category.label} required>
              <Select required value={row.category.value} onChange={event => changeSplit(row.id, 'categoryId', event.target.value)}>
                <option value="">{t('cash.choose')}</option>
                {row.category.options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
              </Select>
            </FormField>
            <FormField label={row.amount.label} required>
              <Input required disabled={row.amountLocked} inputMode={data.money.amount.startsWith('-') ? 'text' : 'decimal'}
                maxLength={23} value={row.amount.value}
                onChange={event => changeSplit(row.id, 'amount', event.target.value)} />
            </FormField>
            <button className={secondary} type="button" onClick={() => change({ ...draft,
              splits: draft.splits.filter(part => part.id !== row.id) })}>{t('cashLabels.removeCategory')}</button>
          </div>)}
          {model.canAddSplit ? <button className={secondary + ' justify-self-start'} type="button" onClick={() => change({
            ...draft, splits: [...draft.splits, { id: nextRowId.current++, categoryId: '', amount: draft.splits.length ? '' : data.money.amount }],
          })}>{t(draft.splits.length ? 'cashLabels.addSplit' : 'cashLabels.assignCategory')}</button> : null}
          {draft.splits.length > 1 ? <p className="text-sm text-[color:var(--tx2)]">
            {t('cashLabels.splitHelp', { total: data.money.amount + ' ' + data.money.currency })}</p> : null}
          {model.availableTags.length ? <FormField label={t('cashLabels.addTag')}>
            <Select value="" onChange={event => { if (event.target.value) change({ ...draft, tagIds: [...draft.tagIds, event.target.value] }) }}>
              <option value="">{t('cash.choose')}</option>
              {model.availableTags.map(tag => <option key={tag.id} value={tag.id}>{tag.label}</option>)}
            </Select>
          </FormField> : null}
          {model.tags.length ? <ul className="flex flex-wrap gap-2">{model.tags.map(tag => <li key={tag.id}>
            <button className={secondary} type="button" aria-label={t('cashLabels.removeTagNamed', { name: tag.label })}
              onClick={() => change({ ...draft, tagIds: draft.tagIds.filter(id => id !== tag.id) })}>
              <bdi>{tag.label}</bdi> ×
            </button></li>)}</ul> : null}
          {error ? <div role="alert"><p>{t(error)}</p>{error === 'cashLabels.classificationConflict' ?
            <button className={secondary} type="button" onClick={reload}>{t('cashLabels.reload')}</button> : null}</div> : null}
          <div className="flex flex-wrap gap-2">
            <button className="admin-button admin-button-primary" type="submit" disabled={!canEdit()}>{t('cashLabels.saveClassification')}</button>
            <button className={secondary} type="button" onClick={closeEditor}>{common('cancel')}</button>
          </div>
        </fieldset>
      </form>
    })() : <>
      {current ? <ClassificationFacts facts={current.facts} /> : null}
      {data.transfer ? <p className="text-sm text-[color:var(--tx2)]">{t('cashLabels.transferHelp')}</p> : null}
      {data.write && !usableLabels ? <button className={secondary + ' justify-self-start'} type="button"
        onClick={() => { if (query.canUse()) void open(financeSettingsPath('labels')) }}>{t('cashLabels.manage')}</button> : null}
      {saved ? <p role="status">{t('cashLabels.savedClassification')}</p> : null}
    </>}
  </Section>
}
