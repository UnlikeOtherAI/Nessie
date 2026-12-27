import { FinanceInput } from '../FinanceDateInput'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FinanceCashCommandSchema } from '@nessie/schemas/finance-cash'
import { useCashPage } from '../../../../facades/finance-cash/api'
import { bankDate, bankDecisionModel, bankInstant, bankListPath, bankStatementModel, type BankDecision } from '../../../../facades/finance-cash/bank-model'
import { useFinanceBookPath } from '../../../../facades/finance-entities/book-scope'
import { downloadAuthedPath } from '../../../../lib/uploads'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { Button } from '../../../primitives/Button'
import { Icon } from '../../../primitives/icons'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { FormField } from '../../../shared/FormField'
import { PageBody, Section } from '../../../shared/PageBody'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { FinanceDataTable } from '../FinanceDataTable'
import { FinanceKeyValueList } from '../FinanceProposalSection'
import { BankFeedback } from './BankFeedback'
import { BankStatementProposals } from './BankStatementProposals'
import { useBankMutation } from './useBankMutation'
import { FinanceBusinessLine } from '../entities/FinanceBusinessLine'

const commandFor = { close: 'statementClose', reopen: 'statementReopen', correct: 'statementCorrect' } as const

export function BankStatementDetails({ id, accountId, proposalId }: {
  id: string; accountId?: string; proposalId?: string
}) {
  const { t, i18n } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const locale = i18n.language
  const open = useOpenRoute()
  const session = useOptionalAuthSession()
  const bookPath = useFinanceBookPath()
  const [selected, setDecision] = useState<{ decision: BankDecision; revision: number }>()
  const decision = selected?.decision
  const [values, setValues] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<unknown>()
  const query = useCashPage('reconciliation', 1, '', { statementView: 'statements', statementId: id,
    ...(accountId && { accountId }) })
  const row = query.data?.rows[0]
  const statement = row?.statement
  const model = row && statement ? bankStatementModel(row, locale, t) : undefined
  const form = decision ? bankDecisionModel(decision, values, t) : undefined
  const canWrite = Boolean(model && query.data?.reconcile)
  const canUse = () => canWrite && query.canUse()
  const mutation = useBankMutation(canUse)
  const stale = Boolean(selected && selected.revision !== statement?.revision)
  const closeDialog = () => { setDecision(undefined); setProblem(undefined); mutation.clear() }
  const request = (action: BankDecision) => {
    if (!canUse() || !statement) return
    setValues({ endDate: statement.endDate, closingAmount: statement.closingAmount, reason: '' })
    setProblem(undefined)
    setDecision({ decision: action, revision: statement.revision })
  }
  const confirm = () => {
    if (!decision || !selected || !statement || stale) return
    const { reason, endDate, closingAmount } = values
    const fields = decision === 'close' ? {} : decision === 'reopen' ? { reason } : { reason, endDate, closingAmount }
    const parsed = FinanceCashCommandSchema.safeParse({ action: commandFor[decision], statementId: id,
      expectedRevision: selected.revision, ...fields })
    if (!parsed.success) { setProblem(parsed.error); return }
    void mutation.run(parsed.data, () => { closeDialog(); query.refetch() })
  }
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private>
    <ScreenHeader title={t('bank.statement')} leading={<Icon name="credits" size="lg" />}
      onBack={() => { void open(bankListPath('statements', accountId)) }}
      actions={canWrite ? model?.decisions.map((action, index) => ({ id: action, label: t('bank.action.' + action),
        primary: index === 0, priority: 100 - index, onSelect: () => request(action) })) : []} />
    <PageBody>
      <FinanceBusinessLine />
      {!query.data ? <BankFeedback error={query.isError ? query.error : undefined} retry={query.refetch} />
        : !statement || !model ? <p role="alert">{t('bank.missing')}</p> : <>
          <BankStatementProposals statementId={id.toLowerCase()} accountId={accountId}
            revision={statement.revision} proposalId={proposalId}
            canDecide={canUse} onCompleted={query.refetch} />
          <Section title={statement.filename ?? t('bank.pasted')}
            description={t('bank.importedOn', { date: bankInstant(statement.importedOn, locale) })}>
            <p role="status">{t(statement.closed ? 'bank.closed' : 'bank.open')}</p>
            {statement.filename ? <Button className="justify-self-start"
              onClick={() => {
                if (!query.canUse()) return
                setProblem(undefined)
                void downloadAuthedPath(bookPath('/api/v1/finance/cash/statements/' + id + '/original'),
                  statement.filename!, session?.token ?? null).catch(setProblem)
              }}>{t('bank.download')}</Button> : null}
          </Section>
          <Section title={model.facts.title}>
            <FinanceKeyValueList
              items={model.facts.facts.map(fact => ({ label: fact.label, value: <bdi>{fact.value}</bdi> }))} />
            {!statement.closed && !statement.canClose ? <p>{t('bank.finishConditions')}</p> : null}
            {statement.closed && !statement.canReopen ? <p>{t('bank.reopenOrder')}</p> : null}
            <div className="flex flex-wrap gap-2">
              {(['unmatched', 'matched'] as const).map(tab => <Button key={tab} onClick={() => {
                if (query.canUse()) void open(bankListPath(tab, accountId, id))
              }}>{t('bank.statementLines.' + tab)}</Button>)}
            </div>
          </Section>
          {model.history.rows.length ? <Section title={model.history.title}>
            <FinanceDataTable model={model.history} />
          </Section> : null}
          {problem && !decision ? <BankFeedback error={problem} /> : null}
        </>}
    </PageBody>
    <ConfirmDialog open={Boolean(decision && form && canWrite)}
      title={form?.title ?? ''} confirmLabel={form?.submitLabel ?? ''}
      pending={mutation.busy} cancelLabel={common('cancel')} onCancel={closeDialog} onConfirm={confirm} stackActionsOnPhone
      confirmDisabled={stale || !form?.fields.every(field => field.value.trim().length > 0)}
      body={decision && form ? <div className="grid gap-3" data-nessie-private>
        <p>{t('bank.actionHelp.' + decision, { date: statement ? bankDate(statement.endDate, locale) : '' })}</p>
        {form.fields.map(field => <FormField key={field.id} label={field.label} required>
          <FinanceInput type={field.control === 'calendar' ? 'date' : 'text'} inputMode={field.control === 'decimal' ? 'decimal' : undefined}
            maxLength={field.id === 'reason' ? 240 : undefined} value={field.value} disabled={mutation.busy}
            onChange={event => {
              setProblem(undefined)
              mutation.clear()
              setValues(current => ({ ...current, [field.id]: event.target.value }))
            }} />
        </FormField>)}
        {stale ? <p role="alert">{t('cash.conflict')}</p>
          : problem || mutation.error ? <BankFeedback error={problem || mutation.error} /> : null}
      </div> : null} />
  </div>
}
