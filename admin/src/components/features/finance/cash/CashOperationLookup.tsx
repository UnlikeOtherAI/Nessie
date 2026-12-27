import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useSearchParams } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FinanceCashRecoveryKeySchema, type FinanceCashRecoveryReference } from '@nessie/schemas/finance-cash-recovery'
import { readTeamContentContext } from '../../../../lib/team-content-context'
import { markCashOperation } from '../../../../facades/finance-cash/uncertain-operations'
import { cashRecordPath } from '../../../../facades/finance-cash/presentation'
import { useCashRecoveryCapability, useCashRecoveryOperation } from '../../../../facades/finance-cash/recovery'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { PageBody } from '../../../shared/PageBody'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { FinanceBusinessLine } from '../entities/FinanceBusinessLine'

function recordPath(target: FinanceCashRecoveryReference['target']) {
  const { id } = target
  switch (target.kind) {
    case 'account': return cashRecordPath('accounts', id)
    case 'entry': return cashRecordPath('transactions', id)
    case 'receipt': return cashRecordPath('receipts', id)
    case 'supplier': return cashRecordPath('suppliers', id)
    case 'bill': return cashRecordPath('suppliers', target.supplierId) + '?bill=' + encodeURIComponent(id)
    case 'statement': return cashRecordPath('reconciliation', id) + '?tab=statements'
    case 'bankLine': return cashRecordPath('reconciliation', id)
    case 'schedule': return cashRecordPath('schedules', id)
    case 'template': return cashRecordPath('templates', id)
    case 'settings': return financeSettingsPath('reporting')
  }
}

export function CashOperationLookup() {
  const [params] = useSearchParams()
  const routeKey = params.get('key')
  // A different operation can open in the same books and route. Retire the
  // prior form and its private read together, including on Back and Forward.
  return <CashOperationForm key={routeKey ?? ''} initialKey={FinanceCashRecoveryKeySchema.safeParse(routeKey).data} />
}

function CashOperationForm({ initialKey }: { initialKey: string | undefined }) {
  const { t, i18n } = useTranslation('finance')
  const open = useOpenRoute()
  const [input, setInput] = useState(initialKey ?? '')
  const [key, setKey] = useState<string | undefined>(initialKey)
  const [invalid, setInvalid] = useState(false)
  const capability = useCashRecoveryCapability()
  const available = Boolean(capability.data?.available)
  const lookup = useCashRecoveryOperation(key, available)
  const result = available ? lookup.data : undefined
  useEffect(() => {
    if (result) markCashOperation(readTeamContentContext(), result.key, false)
  }, [result])
  const path = result && recordPath(result.effect.target)
  const date = result && new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
    .format(new Date(result.committedAt))

  return <div className="flex min-h-0 flex-1 flex-col" data-nessie-private>
    <ScreenHeader title={t('cash.operationLookup')} onBack={() => { void open('/finance/live/month-end') }} />
    <PageBody>
      <FinanceBusinessLine />
      {capability.isLoading ? <p role="status">{t('cash.loading')}</p>
        : !available ? <p role="status">{t('cash.operationUnavailable')}</p> : <>
          <form className="grid max-w-md gap-3" onSubmit={event => {
            event.preventDefault()
            if (!capability.canUse()) return
            const parsed = FinanceCashRecoveryKeySchema.safeParse(input.trim())
            setInvalid(!parsed.success)
            if (!parsed.success) setKey(undefined)
            else if (parsed.data === key) lookup.refetch()
            else setKey(parsed.data)
          }}>
            <FormField label={t('cash.operationKey')} error={invalid ? t('cash.operationInvalid') : undefined}>
              <Input value={input} spellCheck={false} autoComplete="off" maxLength={80}
                onChange={event => { setInput(event.target.value); setInvalid(false); setKey(undefined) }} />
            </FormField>
            <button type="submit" className="admin-button admin-button-primary justify-self-start">
              {t('cash.search')}
            </button>
          </form>
          {key && lookup.isLoading ? <p role="status">{t('cash.loading')}</p> : null}
          {key && lookup.isError ? <p role="status">{t('cash.operationUnavailable')}</p> : null}
          {result ? <p role="status">{t('cash.operationRecorded', { date })}</p> : null}
          {path ? <button type="button" className="admin-button admin-button-secondary self-start"
            onClick={() => { if (lookup.canUse() && capability.canUse()) void open(path) }}>
            {t('cash.operationOpen')}
          </button> : null}
        </>}
    </PageBody>
  </div>
}
