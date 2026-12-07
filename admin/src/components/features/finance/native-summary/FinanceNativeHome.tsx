import { useTranslation } from 'react-i18next'
import { cashErrorKey, useCashPage } from '../../../../facades/finance-cash/api'
import { cashPagePath } from '../../../../facades/finance-cash/presentation'
import { useCashHome } from '../../../../facades/finance-cash-reports/api'
import { useFinanceDraftCapabilities, useFinanceDraftInventory } from '../../../../facades/finance-drafts/reads'
import { useNewInvoice } from '../../../../facades/finance-drafts/useNewInvoice'
import { useGeneralLedger } from '../../../../facades/finance-general-ledger'
import { useFinanceNativeHomeContext, hasNativeAction } from '../../../../facades/finance-native-summary/reads'
import { canReadNativeSummary } from '../../../../facades/finance-native-summary/model'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody } from '../../../shared/PageBody'
import { Row, RowList } from '../../../shared/RowList'
import { SetupStep } from '../../../shared/SetupStep'
import { Icon } from '../../../primitives/icons'
import { FinanceNativeSummary } from './FinanceNativeSummary'
import { FinanceDraftState } from '../drafts/FinanceDraftState'
import { CashOverview } from '../cash/CashReportsWorkspace'

const quiet = 'admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start'

export const FinanceNativeHome = () => {
  const { t } = useTranslation('financeNativeSummary')
  const { t: finance } = useTranslation('finance')
  const admission = useFinancePageAdmission()
  const cash = useCashPage('preferences')
  const canReadCash = Boolean(cash.data && cash.canUse())
  const home = useCashHome(canReadCash)
  const ledger = useGeneralLedger()
  const native = useFinanceNativeHomeContext()
  const drafts = useFinanceDraftCapabilities()
  const canReadDrafts = Boolean(drafts.data && drafts.canUse())
  const inventory = useFinanceDraftInventory({ limit: 1 }, canReadDrafts)
  const newInvoice = useNewInvoice(drafts)
  const open = useOpenRoute()
  const cashHome = home.canUse() ? home.data : undefined
  const context = native.canUse() ? native.data : undefined
  const canSetIssuer = context && hasNativeAction(context, { resourceType: 'finance_issuer', action: 'admin' })
  const canWriteCash = canReadCash && cash.data?.write
  const canImport = canReadCash && cash.data?.reconcile
  const started = cashHome?.started || context?.ledger || ledger.data?.book || inventory.data?.drafts.length
  const sources = [cash, ledger, native, drafts, ...(canReadDrafts ? [inventory] : []), ...(canReadCash ? [home] : [])]
  const failed = sources.filter(source => source.isError && cashErrorKey(source.error) !== 'denied')
  const pending = sources.some(source => !source.isError && !source.canUse())
  const firstTime = !started && !pending && !failed.length && (canWriteCash || canImport || canSetIssuer)
  const hasBooks = canReadCash || canReadDrafts || Boolean(context?.admittedActions.length || ledger.data)
  const go = (path: string, allowed: () => boolean) => () => { if (allowed()) void open(path) }
  const addReceipt = go(cashPagePath('receipts') + '/edit/receipt', () => cash.canUse() && Boolean(cash.data?.write))
  const buttons = [
    ...(canWriteCash && !firstTime ? [{ id: 'receipt', label: finance('cash.action.receipt'), priority: 105,
      primary: true, onSelect: addReceipt }] : []),
    ...(newInvoice.action ? [{ ...newInvoice.action, primary: !canWriteCash || Boolean(firstTime) }] : []),
  ]
  const ownDesk = <button type="button" className={quiet}
    onClick={() => { void open('/finance/live/me') }}>{t('myDesk')}</button>
  const setupSteps = [
    ...(canWriteCash ? [{ title: t('setup.account'), controls: <button type="button" className={quiet}
      onClick={go(cashPagePath('accounts') + '/edit/account', cash.canUse)}>{finance('cash.action.account')}</button> }] : []),
    ...(canWriteCash || canImport ? [{ title: t('setup.expense'), controls: <div className="flex flex-wrap gap-2">
      {canWriteCash && <button type="button" className={quiet} onClick={addReceipt}>{finance('cash.action.receipt')}</button>}
      {canImport && <button type="button" className={quiet}
        onClick={go(cashPagePath('reconciliation') + '/import', cash.canUse)}>{finance('cash.action.import')}</button>}
    </div> }] : []),
    ...(canSetIssuer ? [{ title: t('setup.invoice'), controls: <button type="button" className={quiet}
      onClick={go(financeSettingsPath('issuer'), native.canUse)}>{t('settingsDoor')}</button> }] : []),
  ]
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-live="home">
    <ScreenHeader title={t('title')} leading={<Icon name="credits" size="lg" />} actions={buttons} />
    <PageBody>
      {newInvoice.storageFailed && <FinanceDraftState state="storage" />}
      {!admission.enabled ? <><p role="status">{t('pilot')}</p>{admission.teamId && ownDesk}</> : <>
        {failed.length > 0 && <div role="alert"><p>{t('state.unavailable')}</p>
          <button className={quiet} type="button" onClick={() => failed.forEach(read => read.refetch())}>{t('retry')}</button>
        </div>}
        {firstTime ? <>{setupSteps.map((step, index) =>
          <SetupStep key={step.title} number={index + 1} title={step.title}>{step.controls}</SetupStep>)}
          <button type="button" className={quiet} onClick={() => { void open('/finance/overview') }}>{t('example')}</button>
        </> : !started && pending ? <p role="status">{t('state.loading')}</p>
          : !hasBooks && !failed.length ? <><p>{t('ownOnly')}</p>{ownDesk}</> : <>
            {cashHome && <div data-nessie-private>
              {cashHome.awaitingEntry || cashHome.unmatchedLines ? <section className="grid gap-3">
                <h2 className="font-semibold">{t('toDo')}</h2><RowList label={t('toDo')}>
                {cashHome.awaitingEntry > 0 && <Row wrapTitle title={t('awaitingEntry', { count: cashHome.awaitingEntry })}
                  onClick={go(cashPagePath('receipts') + '?status=unposted', home.canUse)} />}
                {cashHome.unmatchedLines > 0 && <Row wrapTitle title={t('unmatchedLines', { count: cashHome.unmatchedLines })}
                  onClick={go(cashPagePath('reconciliation') + '?tab=unmatched', home.canUse)} />}
              </RowList></section> : <p>{t('cashClear')}</p>}
            </div>}
            {canReadDrafts && !canReadCash && !context?.ledger && <button type="button" className={quiet}
              onClick={go('/finance/live/invoices?tab=drafts', drafts.canUse)}>{t('drafts')}</button>}
            {context && !context.ledger && !canReadCash && !canReadDrafts && !ledger.data &&
              <p role="status">{t('state.noLedger')}</p>}
            {ledger.data && !canReadCash && !context?.ledger && <button type="button" className={quiet}
              onClick={go('/finance/live/general-ledger', ledger.canUse)}>{finance('ledger.title')}</button>}
            {canReadCash && <CashOverview />}
            {context?.ledger && canReadNativeSummary(context) && <FinanceNativeSummary showDestinations={false} />}
          </>}
      </>}
    </PageBody>
  </div>
}
