import { FinanceInput } from '../FinanceDateInput'
import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import type { z } from 'zod'
import { useTranslation } from 'react-i18next'
import { GeneralLedgerCommandSchema,
  type GeneralLedgerCounterpartsSchema, type GeneralLedgerCommand, type GeneralLedgerReceiptSchema,
  type GeneralLedgerSourcePageSchema, type GeneralLedgerWorkspaceSchema } from '@nessie/schemas/finance-general-ledger'
import { ledgerCloseEvidence, ledgerJournalForm, ledgerRecordForm, ledgerSubmit } from '../../../../facades/finance-ledger-presentation'
import type { FinanceField } from '../../../../facades/finance-presentation'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'
import { generalLedgerError, generalLedgerPath, useGeneralLedgerCloseReview, useGeneralLedgerSubmit }
  from '../../../../facades/finance-general-ledger'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'

export type Workspace = z.infer<typeof GeneralLedgerWorkspaceSchema>
export type SourceRow = z.infer<typeof GeneralLedgerSourcePageSchema>['rows'][number]
type Counterpart = z.infer<typeof GeneralLedgerCounterpartsSchema>['rows'][number]
type Book = NonNullable<Workspace['book']>
type Receipt = z.infer<typeof GeneralLedgerReceiptSchema>
type FormAuthority = { canUse: () => boolean; onSaved: (receipt: Receipt) => void }
const primary = 'admin-button admin-button-primary'
const secondary = 'admin-button admin-button-secondary'

type Draft = { fields: Map<string, string>; lines: number[]; nextLine: number }
const Drafts = createContext<Map<string, Draft> | null>(null)

/** The route owns unsaved inputs. A read refresh can retire account options without discarding those inputs. */
export function LedgerDrafts({ children }: { children: ReactNode }) {
  const drafts = useRef(new Map<string, Draft>())
  return <Drafts.Provider value={drafts.current}>{children}</Drafts.Provider>
}

function useLedgerDraft(key: string) {
  const drafts = useContext(Drafts)
  return useState(() => {
    const current = drafts?.get(key)
    if (current) return current
    const draft: Draft = { fields: new Map(), lines: [1, 2], nextLine: 3 }
    drafts?.set(key, draft)
    return draft
  })[0]
}

export function useLedgerSubmission({ canUse, onSaved }: FormAuthority, label: string, ready = true) {
  const { t } = useTranslation('finance')
  const submit = useGeneralLedgerSubmit()
  const [state, setState] = useState({ busy: false, error: '' })
  const pending = useRef(false)
  const model = ledgerSubmit(label, state.busy, ready, state.error, t)
  async function save(input: unknown) {
    if (pending.current || !ready || !canUse()) return
    const parsed = GeneralLedgerCommandSchema.safeParse(input)
    if (!parsed.success) { setState({ busy: false, error: 'invalid' }); return }
    pending.current = true
    setState({ busy: true, error: '' })
    try {
      const receipt = await submit(parsed.data, canUse)
      setState({ busy: false, error: '' })
      onSaved(receipt)
    } catch (error) { setState({ busy: false, error: generalLedgerError(error) }) }
    finally { pending.current = false }
  }
  return { model, state, save }
}

function LedgerForm({ canUse, onSaved, read, label, children, draft, ready = true }: FormAuthority & {
  read: (values: FormData) => unknown; label: string; children: ReactNode; draft: Draft; ready?: boolean;
}) {
  const { model, state, save } = useLedgerSubmission({ canUse, onSaved: receipt => {
    draft.fields.clear()
    onSaved(receipt)
  } }, label, ready)
  return <form noValidate onSubmit={event => { event.preventDefault(); void save(read(new FormData(event.currentTarget))) }} className="grid max-w-3xl gap-4"
    onChange={event => {
      const el = event.target
      if ((el instanceof HTMLInputElement || el instanceof HTMLSelectElement) && el.name) {
        draft.fields.set(el.name, el.value)
      }
    }}>
    <fieldset disabled={state.busy} className="grid min-w-0 gap-4">
      <legend className="sr-only">{label}</legend>
      {children}
    </fieldset>
    {model.notice && <p role="alert">{model.notice}</p>}
    <button type="submit" className={primary + ' justify-self-start'} disabled={model.action.disabled}>{model.action.label}</button>
  </form>
}

function LedgerRecordField({ field: model, max, onChange, excluded = [], controlled = false }: {
  field: FinanceField
  excluded?: readonly string[]
  controlled?: boolean
  max?: string
  onChange?: (value: string) => void
}) {
  const props = { name: model.id, required: model.required,
    ...(controlled ? { value: model.value } : { defaultValue: model.value }) }
  return <FormField label={model.label} required={model.required} help={model.hint}>
    {model.control === 'choice' ? <Select {...props}
      onChange={onChange ? event => onChange(event.target.value) : undefined}>
      {model.options.map(option => <option key={option.id} value={option.id} disabled={excluded.includes(option.id)}>
        {option.label}
      </option>)}
    </Select> : <FinanceInput {...props} type={model.input} inputMode={model.control === 'decimal' ? 'decimal' : undefined}
      maxLength={model.maxLength} min={model.minDate} max={max}
      onChange={onChange ? event => onChange(event.target.value) : undefined} />}
  </FormField>
}

export function LedgerSetupForm({ today, ...authority }: FormAuthority & { today: string }) {
  const { t } = useTranslation('finance')
  const draft = useLedgerDraft('setup')
  const model = ledgerRecordForm('setup', { values: draft.fields, today }, t)
  return <LedgerForm {...authority} draft={draft} label={model.form.submitLabel}
    read={values => ({ action: 'setup', currency: values.get('currency'), opensOn: values.get('opensOn') })}>
    {model.form.fields.map(field => <LedgerRecordField key={field.id} field={field} />)}
  </LedgerForm>
}

export function LedgerAccountForm(authority: FormAuthority) {
  const { t } = useTranslation('finance')
  const draft = useLedgerDraft('account')
  const model = ledgerRecordForm('account', { values: draft.fields }, t)
  return <LedgerForm {...authority} draft={draft} label={model.form.submitLabel}
    read={values => ({ action: 'account', code: String(values.get('code') ?? '').toUpperCase(),
      name: values.get('name'), kind: values.get('kind') })}>
    {model.form.fields.map(field => <LedgerRecordField key={field.id} field={field} />)}
  </LedgerForm>
}

export function LedgerJournalForm({ book, accounts, today, source, aliases = [], ...authority }: FormAuthority & {
  book: Book; accounts: Workspace['accounts']; today: string; source?: SourceRow; aliases?: Counterpart[];
}) {
  const { t, i18n } = useTranslation('finance')
  const separator = new Intl.NumberFormat(i18n.language).formatToParts(1.1)
    .find(part => part.type === 'decimal')?.value ?? '.'
  const draft = useLedgerDraft(source?.ref.id ?? 'journal')
  const [lines, setLines] = useState(draft.lines)
  const [counterpart, setCounterpart] = useState(draft.fields.get('alias') ?? '')
  const priorPeriod = source && book.closedThrough && source.date <= book.closedThrough
  const saveLines = (next: number[]) => { draft.lines = next; setLines(next) }
  const read = (values: FormData) => {
    const alias = aliases.find(row => !row.journalId && row.ref.id === counterpart)
    return {
      action: 'post', kind: priorPeriod ? 'adjustment' : source ? 'manual' : values.get('kind'),
      date: priorPeriod ? values.get('date') : source?.date ?? values.get('date'), memo: values.get('memo'),
      ...(source && { source: { primary: source.ref, ...(source.rate && { rateId: source.rate.id }),
        ...(priorPeriod && { priorPeriod: { sourceDate: source.date, reason: values.get('priorPeriodReason') } }),
        ...(alias && { aliases: [alias.ref] }), ...(counterpart === 'separate' && { distinctReason: values.get('distinctReason') }) } }),
      lines: lines.map(index => ({ accountId: values.get('account-' + index), side: values.get('side-' + index),
        amount: String(values.get('amount-' + index) ?? '').trim().replace(separator, '.') })),
    }
  }
  const model = ledgerJournalForm({
    values: draft.fields, lines, accounts, today, opensOn: book.opensOn, currency: book.currency,
    source, aliases, counterpart, priorPeriod: Boolean(priorPeriod),
  }, t)
  return <LedgerForm {...authority} draft={draft} label={model.form.submitLabel} read={read}>
    {source ? <div>
      {model.sourceEvidence.map((text, index) => <p key={index} className="break-words">{text}</p>)}
    </div> : <div className="grid gap-4 sm:grid-cols-2">
      {model.header.map(field => <LedgerRecordField key={field.id} field={field} />)}
    </div>}
    {model.alias && <LedgerRecordField field={model.alias} controlled
      excluded={model.excludedAliases} onChange={setCounterpart} />}
    {model.form.notice && <p>{model.form.notice}</p>}
    {model.details.map(field => <LedgerRecordField key={field.id} field={field} />)}
    {model.lines.map(line => <fieldset key={line.id} className="grid min-w-0 gap-2 sm:grid-cols-3">
      <legend>{line.title}</legend>
      {line.fields.map(field => <LedgerRecordField key={field.id} field={field} />)}
      {line.remove && <button type="button" className={secondary + ' justify-self-start'}
        onClick={() => saveLines(lines.filter(id => id !== line.id))}>{line.remove.label}</button>}
    </fieldset>)}
    {model.add && <button type="button" className={secondary + ' justify-self-start'} onClick={() => {
      const index = draft.nextLine++
      saveLines([...lines, index])
    }}>{model.add.label}</button>}
  </LedgerForm>
}

export function LedgerPeriodForm({ action, book, today, journalId, ...authority }: FormAuthority & {
  action: 'close' | 'reverse'; book: Book; today: string; journalId?: string;
}) {
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  const draft = useLedgerDraft(action)
  const [closeDate, setCloseDate] = useState(draft.fields.get('date') ?? '')
  const [acknowledged, setAcknowledged] = useState<string>()
  const dateEligible = /^\d{4}-\d{2}-\d{2}$/.test(closeDate) && closeDate >= book.opensOn
    && closeDate <= today && (!book.closedThrough || closeDate > book.closedThrough)
  const coverage = useGeneralLedgerCloseReview(action === 'close' && dateEligible ? closeDate : undefined)
  const reviewed = coverage.data?.until === closeDate ? coverage.data : undefined
  const evidence = reviewed && ledgerCloseEvidence(reviewed, acknowledged, t)
  const ready = action !== 'close' || Boolean(evidence && coverage.canUse()
    && (!evidence.acknowledgement || evidence.acknowledgement.checked))
  const model = ledgerRecordForm(action, { values: draft.fields, opensOn: book.opensOn }, t)
  const [date, memo] = model.form.fields
  const read = (values: FormData) => ({ action, date: values.get('date'), memo: values.get('memo'),
    ...(action === 'close' ? { expectedThroughSequence: book.throughSequence, expectedSourceCoverage: reviewed?.hash } : { journalId }),
  }) as GeneralLedgerCommand
  return <LedgerForm {...authority} draft={draft} ready={ready}
    canUse={() => authority.canUse() && (action !== 'close' || coverage.canUse())}
    label={model.form.submitLabel} read={read}>
    <p>{model.form.context}</p>
    <LedgerRecordField field={date!} max={action === 'close' ? today : undefined} onChange={setCloseDate} />
    {action === 'close' && dateEligible && <div className="grid justify-items-start gap-2">
      {reviewed && evidence ? <>
        <p>{evidence.notice}</p>
        <button type="button" className={secondary} onClick={() => {
          if (!coverage.canUse()) return
          void open(generalLedgerPath + '/sources?' + new URLSearchParams({ from: reviewed.from, until: reviewed.until,
            throughSequence: book.throughSequence }))
        }}>{evidence.sources.label}</button>
        {evidence.acknowledgement && <label className="flex items-start gap-2">
          <input type="checkbox" checked={evidence.acknowledgement.checked}
            onChange={event => setAcknowledged(event.target.checked ? reviewed.hash : undefined)} />
          {evidence.acknowledgement.label}
        </label>}
      </> : coverage.error ? <>
        <p role="alert">{t('ledger.errors.' + generalLedgerError(coverage.error))}</p>
        <button type="button" className={secondary} onClick={coverage.refetch}>{t('cash.retry')}</button>
      </> : <p role="status">{t('cash.loading')}</p>}
    </div>}
    <LedgerRecordField field={memo!} />
  </LedgerForm>
}
