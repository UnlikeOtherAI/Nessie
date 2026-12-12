import { useTranslation } from 'react-i18next'
import { FINANCE_STATEMENT_MATCH_LIMIT, type FinanceCashRow } from '@nessie/schemas/finance-cash'
import type { FinanceCurrency } from '@nessie/schemas/finance-money'
import { bankAmount, bankCandidateTitle, bankCandidatesModel, bankSum } from '../../../../facades/finance-cash/bank-model'
import { Checkbox } from '../../../primitives/Checkbox'
import { FinanceDataTable } from '../FinanceDataTable'

export type BankChoice = { id: string; title: string; date: string; amount: string }

/** Choose several free movements whose exact sum settles one bank line, such as a transfer and its fee. */
export function BankCombineMatch({ rows, chosen, onChoose, currency, lineAmount, canUse, onMatch }: {
  rows: FinanceCashRow[]; chosen: readonly BankChoice[]; onChoose: (chosen: BankChoice[]) => void
  currency: FinanceCurrency; lineAmount: string; canUse: () => boolean; onMatch: () => void
}) {
  const { t, i18n } = useTranslation('finance')
  const total = bankSum(currency, chosen.map(choice => choice.amount))
  const exact = chosen.length > 0 && total === bankSum(currency, [lineAmount])
  const isChosen = (id: string) => chosen.some(choice => choice.id === id)
  const toggle = (row: FinanceCashRow, selected: boolean) => {
    if (!selected) onChoose(chosen.filter(choice => choice.id !== row.id))
    else if (row.date && row.amount)
      onChoose([...chosen, { id: row.id, title: bankCandidateTitle(row), date: row.date, amount: row.amount }])
  }
  return <>
    <FinanceDataTable model={bankCandidatesModel(rows, i18n.language, t)} expandable={false}
      renderCell={(tableRow, column) => {
        const row = column === 'title' ? rows.find(candidate => candidate.id === tableRow.id) : undefined
        return row ? <Checkbox target="touch" label={bankCandidateTitle(row)} checked={isChosen(row.id)}
          disabled={!isChosen(row.id) && chosen.length >= FINANCE_STATEMENT_MATCH_LIMIT}
          onChange={selected => toggle(row, selected)} /> : undefined
      }} />
    <p role="status">{t('bank.selectedTotal', { selected: bankAmount(total, currency, i18n.language),
      amount: bankAmount(lineAmount, currency, i18n.language), number: chosen.length })}</p>
    <button type="button" className="admin-button admin-button-primary justify-self-start" disabled={!exact || !canUse()}
      onClick={() => { if (exact && canUse()) onMatch() }}>{t('bank.matchSelected')}</button>
  </>
}
