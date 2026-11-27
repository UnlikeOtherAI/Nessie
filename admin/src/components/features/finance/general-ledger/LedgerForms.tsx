import { createContext, useContext, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { z } from 'zod'
import { useTranslation } from 'react-i18next'
import { FinanceCurrencySchema } from '@nessie/schemas/finance-money'
import { GeneralLedgerAccountKindSchema, GeneralLedgerCommandSchema, GeneralLedgerJournalKindSchema,
  type GeneralLedgerCounterpartsSchema, type GeneralLedgerCommand, type GeneralLedgerReceiptSchema,
  type GeneralLedgerSourcePageSchema, type GeneralLedgerWorkspaceSchema } from '@nessie/schemas/finance-general-ledger'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'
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

const field = (draft: Draft, name: string, fallback = '') => ({ name, defaultValue: draft.fields.get(name) ?? fallback })

function LedgerForm({ canUse, onSaved, read, label, children, draft, ready = true }: FormAuthority & {
  read: (values: FormData) => unknown; label: string; children: ReactNode; draft: Draft; ready?: boolean;
}) {
  const { t } = useTranslation('finance')
  const submit = useGeneralLedgerSubmit()
  const [state, setState] = useState({ busy: false, error: '' })
  const pending = useRef(false)
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || !ready || !canUse()) return
    const parsed = GeneralLedgerCommandSchema.safeParse(read(new FormData(event.currentTarget)))
    if (!parsed.success) { setState({ busy: false, error: 'invalid' }); return }
    pending.current = true
    setState({ busy: true, error: '' })
    try {
      const receipt = await submit(parsed.data, canUse)
      setState({ busy: false, error: '' })
      draft.fields.clear()
      onSaved(receipt)
    } catch (error) { setState({ busy: false, error: generalLedgerError(error) }) }
    finally { pending.current = false }
  }
  return <form noValidate onSubmit={event => { void save(event) }} className="grid max-w-3xl gap-4"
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
    {state.error && <p role="alert">{t('ledger.errors.' + state.error)}</p>}
    <button type="submit" className={primary + ' justify-self-start'} disabled={state.busy || !ready}>{label}</button>
  </form>
}

export function LedgerSetupForm({ today, ...authority }: FormAuthority & { today: string }) {
  const { t } = useTranslation('finance')
  const draft = useLedgerDraft('setup')
  return <LedgerForm {...authority} draft={draft} label={t('ledger.createBooks')}
    read={values => ({ action: 'setup', currency: values.get('currency'), opensOn: values.get('opensOn') })}>
    <FormField label={t('ledger.currency')} required><Select {...field(draft, 'currency')} required>
      <option value="">{t('ledger.choose')}</option>
      {FinanceCurrencySchema.options.map(currency => <option key={currency}>{currency}</option>)}
    </Select></FormField>
    <FormField label={t('ledger.opensOn')} required>
      <Input {...field(draft, 'opensOn', today)} type="date" required />
    </FormField>
  </LedgerForm>
}

export function LedgerAccountForm(authority: FormAuthority) {
  const { t } = useTranslation('finance')
  const draft = useLedgerDraft('account')
  return <LedgerForm {...authority} draft={draft} label={t('ledger.addAccount')}
    read={values => ({ action: 'account', code: String(values.get('code') ?? '').toUpperCase(),
      name: values.get('name'), kind: values.get('kind') })}>
    <FormField label={t('ledger.code')} required><Input {...field(draft, 'code')} maxLength={24} required /></FormField>
    <FormField label={t('ledger.name')} required><Input {...field(draft, 'name')} maxLength={240} required /></FormField>
    <FormField label={t('ledger.accountKind')} required><Select {...field(draft, 'kind')} required>
      <option value="">{t('ledger.choose')}</option>
      {GeneralLedgerAccountKindSchema.options.map(kind => <option key={kind} value={kind}>{t('ledger.' + kind)}</option>)}
    </Select></FormField>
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
  return <LedgerForm {...authority} draft={draft} label={t('ledger.post')} read={read}>
    {source ? <div>
      <p className="break-words">{source.label} · {source.date} · {source.amount} {source.currency}</p>
      {source.rate && <p>{t('ledger.rate', { rate: source.rate.value, source: source.rate.source })}</p>}
      <p>{t('ledger.sourcePostingAmount', { amount: source.postingAmount, currency: book.currency })}</p>
    </div> : <div className="grid gap-4 sm:grid-cols-2">
      <FormField label={t('ledger.journalKind')} required><Select {...field(draft, 'kind', 'manual')} required>
        {GeneralLedgerJournalKindSchema.options.map(kind => <option key={kind} value={kind}>{t('ledger.' + kind)}</option>)}
      </Select></FormField>
      <FormField label={t('ledger.effectiveDate')} required>
        <Input {...field(draft, 'date', today)} type="date" min={book.opensOn} required />
      </FormField>
    </div>}
    {aliases.length > 0 && <FormField label={t('ledger.samePayment')} help={t('ledger.samePaymentHelp')}>
      <Select name="alias" value={counterpart} onChange={event => setCounterpart(event.target.value)}>
        <option value="">{t('ledger.choose')}</option>
        {aliases.map(item => <option key={item.ref.id} value={item.ref.id} disabled={Boolean(item.journalId)}>
          {item.journalId ? item.label + ' · ' + t('ledger.posted') : item.label}
        </option>)}
        <option value="separate">{t('ledger.keepSeparate')}</option>
      </Select>
    </FormField>}
    {priorPeriod && <>
      <p>{t('ledger.priorPeriodHelp')}</p>
      <FormField label={t('ledger.effectiveDate')} required>
        <Input {...field(draft, 'date', today)} type="date" min={book.opensOn} required />
      </FormField>
      <FormField label={t('ledger.priorPeriodReason')} required>
        <Input {...field(draft, 'priorPeriodReason')} maxLength={240} required />
      </FormField>
    </>}
    {counterpart === 'separate' && <FormField label={t('ledger.reason')} required>
      <Input {...field(draft, 'distinctReason')} maxLength={240} required />
    </FormField>}
    <FormField label={t('ledger.memo')} required>
      <Input {...field(draft, 'memo', source?.label)} maxLength={240} required />
    </FormField>
    {lines.map((index, position) => <fieldset key={index} className="grid min-w-0 gap-2 sm:grid-cols-3">
      <legend>{t('ledger.line', { number: position + 1 })}</legend>
      <FormField label={t('ledger.account')} required><Select {...field(draft, 'account-' + index)} required>
        <option value="">{t('ledger.choose')}</option>
        {accounts.map(account => <option key={account.id} value={account.id}>{account.code} {account.name}</option>)}
      </Select></FormField>
      <FormField label={t('ledger.side')} required>
        <Select {...field(draft, 'side-' + index, position ? 'credit' : 'debit')} required>
        <option value="debit">{t('ledger.debit')}</option><option value="credit">{t('ledger.credit')}</option>
      </Select></FormField>
      <FormField label={t('ledger.amount', { currency: book.currency })} required>
        <Input {...field(draft, 'amount-' + index, source?.postingAmount ?? '')} inputMode="decimal" maxLength={22} required />
      </FormField>
      {lines.length > 2 && <button type="button" className={secondary + ' justify-self-start'}
        onClick={() => saveLines(lines.filter(line => line !== index))}>{t('ledger.removeLine')}</button>}
    </fieldset>)}
    {lines.length < 100 && <button type="button" className={secondary + ' justify-self-start'} onClick={() => {
      const index = draft.nextLine++
      saveLines([...lines, index])
    }}>{t('ledger.addLine')}</button>}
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
  const ready = action !== 'close' || Boolean(reviewed && coverage.canUse()
    && (!reviewed.pending || acknowledged === reviewed.hash))
  const read = (values: FormData) => ({ action, date: values.get('date'), memo: values.get('memo'),
    ...(action === 'close' ? { expectedThroughSequence: book.throughSequence, expectedSourceCoverage: reviewed?.hash } : { journalId }),
  }) as GeneralLedgerCommand
  return <LedgerForm {...authority} draft={draft} ready={ready}
    canUse={() => authority.canUse() && (action !== 'close' || coverage.canUse())}
    label={t(action === 'close' ? 'ledger.closePeriod' : 'ledger.reverseJournal')} read={read}>
    <p>{t(action === 'close' ? 'ledger.closeHelp' : 'ledger.reverseHelp')}</p>
    <FormField label={t(action === 'close' ? 'ledger.closeThrough' : 'ledger.effectiveDate')} required>
      <Input {...field(draft, 'date')} type="date" min={book.opensOn} max={action === 'close' ? today : undefined}
        onChange={event => setCloseDate(event.target.value)} required />
    </FormField>
    {action === 'close' && dateEligible && <div className="grid justify-items-start gap-2">
      {reviewed ? <>
        <p>{t('ledger.closeCoverage', { count: reviewed.pending, from: reviewed.from, until: reviewed.until })}</p>
        <button type="button" className={secondary} onClick={() => {
          if (!coverage.canUse()) return
          void open(generalLedgerPath + '/sources?' + new URLSearchParams({ from: reviewed.from, until: reviewed.until,
            throughSequence: book.throughSequence }))
        }}>{t('ledger.sources')}</button>
        {reviewed.pending > 0 && <label className="flex items-start gap-2">
          <input type="checkbox" checked={acknowledged === reviewed.hash}
            onChange={event => setAcknowledged(event.target.checked ? reviewed.hash : undefined)} />
          {t('ledger.acknowledgeCloseCoverage')}
        </label>}
      </> : coverage.error ? <>
        <p role="alert">{t('ledger.errors.' + generalLedgerError(coverage.error))}</p>
        <button type="button" className={secondary} onClick={coverage.refetch}>{t('cash.retry')}</button>
      </> : <p role="status">{t('cash.loading')}</p>}
    </div>}
    <FormField label={t('ledger.reason')} required><Input {...field(draft, 'memo')} maxLength={240} required /></FormField>
  </LedgerForm>
}
