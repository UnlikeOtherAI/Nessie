import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FinanceNativeIdSchema } from '@nessie/schemas'
import { useFinancePageAdmission, useFinancePageRead } from '../../../../facades/finance-page-read'
import { useSettlementBinding, useSettlementContext } from '../../../../facades/finance-native-settlements/provider'
import { readSettlementInventory, readSettlementInventoryLocation,
  writeSettlementInventoryLocation } from '../../../../facades/finance-native-settlements/boundary'
import type { SettlementContext, SettlementFilter } from '../../../../facades/finance-native-settlements/contracts'
import { useSettlementJournal } from '../../../../facades/finance-native-settlements/useSettlementJournal'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { FinanceClientFilterHeader } from '../FinanceClientFilterHeader'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { FinanceDataTable } from '../FinanceDataTable'
import { settlementInventoryPresentation, settlementPageSize } from '../../../../facades/finance-native-settlements/presentation'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { Icon } from '../../../primitives/icons'
import { SettlementState } from './SettlementState'
import { SettlementActionForm } from './SettlementActionForm'
import { SettlementDebtor } from './SettlementDebtor'
import { SettlementOutcome } from './SettlementOutcome'
import { ApplicationProposals } from './ApplicationProposals'
import { SettlementProposals } from './SettlementProposals'

export const FinanceNativeSettlementInventory = ({ filter = null }: { filter?: SettlementFilter | null }) => {
  const { t } = useTranslation('financeNativeSettlements')
  const binding = useSettlementBinding(); const context = useSettlementContext()
  const admission = useFinancePageAdmission(); const open = useOpenRoute()
  const [, setParams] = useSearchParams()
  const validFilter = !filter || (filter.client.organizationId === admission.organizationId
    && filter.client.teamId === admission.teamId && filter.basis === 'economic_debtor')
  const state = !binding ? 'unavailable' : !admission.enabled ? 'authority' : !validFilter ? 'invalid'
    : context.isError ? 'unavailable' : !context.data ? 'pending' : null
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-native-settlement-inventory>
    <FinanceClientFilterHeader available={admission.enabled && validFilter && Boolean(binding)} context={filter && !state ? <p>{t('filtered')}</p> : null}
      applied={Boolean(filter)} onChoose={client => setParams(current => {
        const next = writeSettlementInventoryLocation(current, [])
        next.set('client', JSON.stringify(client))
        return next
      })} onClear={() => setParams(current => {
        const next = writeSettlementInventoryLocation(current, [])
        next.delete('client')
        return next
      })}
      title={t('title')} leading={<Icon name="fileText" size="lg" />} wrapTitle
      onBack={() => { void open('/finance') }} />
    {state ? <PageBody><SettlementState state={state} retry={binding ? context.refetch : undefined} /></PageBody>
      : <Inventory key={admission.identity + context.data!.ledgerId + JSON.stringify(filter)}
        context={context.data!} filter={filter} canUse={context.canUse} />}
  </div>
}
const Inventory = ({ context, filter, canUse }: { context: SettlementContext; filter: SettlementFilter | null;
  canUse: () => boolean
}) => {
  const { t, i18n } = useTranslation('financeNativeSettlements')
  const binding = useSettlementBinding()!; const open = useOpenRoute()
  const [params, setParams] = useSearchParams()
  const proposalId = FinanceNativeIdSchema.safeParse(params.get('proposal'))
  const applicationProposal = FinanceNativeIdSchema.safeParse(params.get('applicationProposal'))
  const route = readSettlementInventoryLocation(params, context.ledgerId)
  const trail = route?.trail ?? []
  const [recording, setRecording] = useState(false)
  const point = route?.snapshot ?? { ledgerId: context.ledgerId }
  const query = useFinancePageRead(['native-settlements', context.ledgerId, filter, trail, point], async () =>
    readSettlementInventory(await binding.adapter.listSettlements({ snapshot: point,
      filter, cursor: trail.at(-1), limit: settlementPageSize }), context, filter), canUse() && Boolean(route))
  const journal = useSettlementJournal(context.ledgerId, binding.adapter, canUse,
    action => context.effects === 'admitted' && context.actions.includes(action))
  const receiptId = journal.entries.filter(entry => entry.state === 'committed').at(-1)?.receipt?.id
  const refreshed = useRef<string | undefined>(undefined)
  useEffect(() => {
    // A newly committed receipt belongs in the list it was recorded from.
    if (receiptId && refreshed.current !== receiptId) { refreshed.current = receiptId; query.refetch() }
  }, [query, receiptId])
  const canRecord = context.issuer && context.effects === 'admitted' && context.actions.includes('settlement.record')
    && binding.selectors.clientPicker && binding.selectors.evidencePicker
  const refresh = () => { setParams(writeSettlementInventoryLocation(params, [])); query.refetch() }
  const active = () => query.canUse() && canUse()
  const model = settlementInventoryPresentation({
    page: query.data, pageIndex: trail.length, active: canUse(), filtered: Boolean(filter),
    canRecord: Boolean(canRecord),
    effectsUnavailable: context.effects === 'unavailable', recording,
  }, i18n.language, t)
  const inventory = model.inventory
  const state = !route ? 'invalid' : query.isError ? 'unavailable' : !inventory ? 'pending' : null
  return <>
    <PageBody className="[overflow-wrap:anywhere]">
      <p>{model.intro}</p>
      {context.effects === 'unavailable' ? <SettlementState state="effectsUnavailable" /> : null}
      <div className="flex flex-wrap gap-3">
        {model.record ? <button type="button" className="admin-button admin-button-primary min-h-11"
          disabled={model.record.disabled} onClick={() => setRecording(value => !value)}>
          {model.record.label}</button> : null}
        <button type="button" className="admin-button admin-button-secondary min-h-11" onClick={refresh}>
          {model.refresh.label}</button>
      </div>
      <SettlementOutcome journal={journal} />
      {!filter || proposalId.success ? <SettlementProposals ledgerId={context.ledgerId} filter={filter}
        proposalId={proposalId.success ? proposalId.data : undefined}
        canRecord={canUse() && context.effects === 'admitted' && context.actions.includes('settlement.record')}
        onRecorded={refresh} /> : null}
      {!filter || applicationProposal.success ? <ApplicationProposals context={context} filter={filter}
        proposalId={applicationProposal.success ? applicationProposal.data : undefined}
        canUse={canUse} onCompleted={refresh} /> : null}
      {model.recording ? <SettlementActionForm mode="settlement.record" context={context}
        journal={journal} canUse={canUse} /> : null}
      {state ? <SettlementState state={state}
        retry={state === 'invalid' ? refresh : state === 'unavailable' ? query.refetch : undefined} />
        : inventory ? <div data-nessie-private>
          <FinanceDataTable model={inventory.table} expandable={false} onOpen={id => {
            const row = inventory.rows.find(row => row.id === id)
            if (row && active()) void open(row.open.path)
          }} renderCell={(row, column) => {
            if (column !== 'debtor') return undefined
            const presentation = inventory.rows.find(item => item.id === row.id)
            return presentation ? <SettlementDebtor destination={presentation.debtor} canUse={active} /> : undefined
          }} />
          <p className="mt-3 text-sm text-[color:var(--tx2)]">{inventory.coverage}</p>
        </div> : null}
    </PageBody>
    {query.data && inventory ? <PageFooter><PaginationFooter {...inventory.pagination}
      label="" showPageSize={false} onPageSizeChange={() => undefined} onPageChange={next => {
        if (!query.canUse()) return
        const walk = next < trail.length ? trail.slice(0, -1)
          : query.data!.nextCursor ? [...trail, query.data!.nextCursor!] : trail
        setParams(writeSettlementInventoryLocation(params, walk, query.data!.snapshot))
      }} /></PageFooter> : null}
  </>
}
