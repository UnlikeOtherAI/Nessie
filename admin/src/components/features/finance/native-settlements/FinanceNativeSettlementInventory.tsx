import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useFinancePageAdmission, useFinancePageRead } from '../../../../facades/finance-page-read'
import { useSettlementBinding, useSettlementContext } from '../../../../facades/finance-native-settlements/provider'
import { readSettlementInventory, settlementPath, readSettlementInventoryLocation,
  writeSettlementInventoryLocation } from '../../../../facades/finance-native-settlements/boundary'
import type { SettlementContext, SettlementFilter } from '../../../../facades/finance-native-settlements/contracts'
import { useSettlementJournal } from '../../../../facades/finance-native-settlements/useSettlementJournal'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { DataTable } from '../../../shared/DataTable'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { Icon } from '../../../primitives/icons'
import { FinanceHelpLayout } from '../FinanceHelpLayout'
import { SettlementHelp } from './SettlementHelp'
import { SettlementState } from './SettlementState'
import { SettlementActionForm } from './SettlementActionForm'
import { SettlementDebtor } from './SettlementDebtor'
import { SettlementOutcome } from './SettlementOutcome'

export const FinanceNativeSettlementInventory = ({ filter = null }: { filter?: SettlementFilter | null }) => {
  const { t } = useTranslation('financeNativeSettlements')
  const binding = useSettlementBinding(); const context = useSettlementContext()
  const admission = useFinancePageAdmission(); const open = useOpenRoute()
  const validFilter = !filter || (filter.client.organizationId === admission.organizationId
    && filter.client.teamId === admission.teamId && filter.basis === 'economic_debtor')
  const state = !binding ? 'unavailable' : !admission.enabled ? 'authority' : !validFilter ? 'invalid'
    : context.isError ? 'unavailable' : !context.data ? 'pending' : null
  return <FinanceHelpLayout screenId="native-settlements" help={<SettlementHelp />}><div className="flex h-full min-h-0 min-w-0 flex-col" data-native-settlement-inventory>
    <ScreenHeader title={t('title')} leading={<Icon name="fileText" size="lg" />} wrapTitle
      onBack={() => { void open('/finance') }} />
    {state ? <PageBody><SettlementState state={state} retry={binding ? context.refetch : undefined} /></PageBody>
      : <Inventory key={admission.identity + context.data!.ledgerId + JSON.stringify(filter)}
        context={context.data!} filter={filter} canUse={context.canUse} />}
  </div></FinanceHelpLayout>
}
const Inventory = ({ context, filter, canUse }: { context: SettlementContext; filter: SettlementFilter | null;
  canUse: () => boolean
}) => {
  const { t } = useTranslation('financeNativeSettlements')
  const binding = useSettlementBinding()!; const open = useOpenRoute()
  const [params, setParams] = useSearchParams()
  const route = readSettlementInventoryLocation(params, context.ledgerId)
  const trail = route?.trail ?? []
  const [recording, setRecording] = useState(false)
  const point = route?.snapshot ?? { ledgerId: context.ledgerId }
  const query = useFinancePageRead(['native-settlements', context.ledgerId, filter, trail, point], async () =>
    readSettlementInventory(await binding.adapter.listSettlements({ snapshot: point,
      filter, cursor: trail.at(-1), limit: 25 }), context, filter), canUse() && Boolean(route))
  const journal = useSettlementJournal(context.ledgerId, binding.adapter, canUse,
    action => context.effects === 'admitted' && context.actions.includes(action))
  const canRecord = context.issuer && context.effects === 'admitted' && context.actions.includes('settlement.record')
    && binding.selectors.clientPicker && binding.selectors.evidencePicker
  const refresh = () => { setParams(writeSettlementInventoryLocation(params, [])); query.refetch() }
  return <>
    <PageBody className="[overflow-wrap:anywhere]">
      <p>{t(context.effects === 'unavailable' ? 'readOnlyIntro' : 'inventoryIntro')}</p>
      {context.effects === 'unavailable' ? <SettlementState state="effectsUnavailable" /> : null}
      {filter ? <p>{t('filtered')}</p> : null}
      <div className="flex flex-wrap gap-3">
        {canRecord ? <button type="button" className="admin-button admin-button-primary min-h-11"
          disabled={!canUse()} onClick={() => setRecording(value => !value)}>{t('actions.settlement.record')}</button> : null}
        <button type="button" className="admin-button admin-button-secondary min-h-11" onClick={refresh}>
          {t('refresh')}</button>
      </div>
      <SettlementOutcome journal={journal} />
      {recording && canRecord ? <SettlementActionForm mode="settlement.record" context={context}
        journal={journal} canUse={canUse} /> : null}
      {!route ? <SettlementState state="invalid" retry={refresh} /> : query.isError ? <SettlementState state="unavailable" retry={query.refetch} /> : !query.data
        ? <SettlementState state="pending" /> : <div data-nessie-private>
          <DataTable expandable={false} label={t('title')} stackBelowSm layout="fixed"
            rows={query.data.settlements} rowKey={row => row.value.id} empty={t('empty')}
            onRowClick={row => { if (query.canUse() && canUse()) void open(settlementPath(row.value.id)) }}
            rowActionLabel={() => t('open')} columns={[
              { key: 'reference', header: t('fields.evidence'), render: row => row.value.evidence.reference },
              { key: 'debtor', header: t('fields.debtor'), render: row =>
                <SettlementDebtor reference={row.value.economicDebtor} canUse={() => query.canUse() && canUse()} /> },
              { key: 'received', header: t('received'), render: row => row.value.receivedDate },
              { key: 'payer', header: t('fields.payer'), render: row => row.value.payer.description },
              { key: 'money', header: t('recordedCash'), render: row => row.value.money.amount + ' ' + row.value.money.currency },
            ]} />
          <p className="mt-3 text-sm text-[color:var(--tx2)]">{t(query.data.pageCoverage === 'page' ? 'pageCoverage' : 'coverage')}</p>
        </div>}
    </PageBody>
    {query.data ? <PageFooter><PaginationFooter canNext={Boolean(query.data.nextCursor)}
      canPrevious={trail.length > 0} label="" positionLabel={t('page', { page: trail.length + 1 })}
      page={trail.length} pageCount={trail.length + (query.data.nextCursor ? 2 : 1)}
      pageSize={25} showPageSize={false} onPageSizeChange={() => undefined} onPageChange={next => {
        if (!query.canUse()) return
        const walk = next < trail.length ? trail.slice(0, -1)
          : query.data!.nextCursor ? [...trail, query.data!.nextCursor!] : trail
        setParams(writeSettlementInventoryLocation(params, walk, query.data!.snapshot))
      }} /></PageFooter> : null}
  </>
}
