import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import {
  acknowledgeRegisterChange,
  checkRegisterMonitor,
  complianceErrorKey,
  createComplianceObligation,
  seedEntityObligations,
  updateComplianceObligation,
  upsertRegisterMonitor,
  useComplianceDashboard,
  type GbVatSchedule,
  type CheckRegisterMonitorInput,
  type ComplianceErrorKey,
  type CreateComplianceObligationInput,
  type CreateRegisterMonitorInput,
  type UpdateComplianceObligationInput,
} from '../../../../facades/finance-compliance/api'
import { useFinanceEntities } from '../../../../facades/finance-entities/api'
import { withFinanceEntityParam } from '../../../../facades/finance-entities/active-entity'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useMobileLayout } from '../../../../navigation/mobile-shell'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTabParam } from '../../../../navigation/useTabParam'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { Button } from '../../../primitives/Button'
import { TabBar } from '../../../primitives/TabBar'
import { Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { PageBody } from '../../../shared/PageBody'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { FinanceMobileDisclosure } from '../FinanceMobileDisclosure'
import { FinanceReadState } from '../FinanceReadState'
import { ComplianceDeadlinesPanel } from './ComplianceDeadlinesPanel'
import { CountryExportsCataloguePanel } from './CountryExportsCataloguePanel'
import { NationalRegistersPanel } from './NationalRegistersPanel'

const COMPLIANCE_TABS = ['deadlines', 'registers', 'catalogue'] as const
const DEFAULT_TAX_YEAR = Math.min(2027, Math.max(2025, new Date().getFullYear()))
const TAX_YEARS = [2025, 2026, 2027] as const

type NoticeState = { kind: 'status'; text: string } | { kind: 'error'; key: ComplianceErrorKey }

export function FinanceComplianceDashboard() {
  const { t, i18n } = useTranslation('finance')
  const { t: help } = useTranslation('financeHelp')
  const mobile = useMobileLayout()
  const api = useApiClient()
  const open = useOpenRoute()
  const [params, setParams] = useSearchParams()
  const hasEntityParam = params.has('entityId')
  const rawEntityId = (params.get('entityId') ?? '').trim()
  const entitySelectionInvalid = hasEntityParam && rawEntityId.length === 0
  const selectedEntityId = rawEntityId
  const [tab, setTab] = useTabParam('tab', COMPLIANCE_TABS, 'deadlines')
  const entitiesQuery = useFinanceEntities()
  const dashboard = useComplianceDashboard(
    selectedEntityId ? { entityId: selectedEntityId } : undefined,
    !entitySelectionInvalid,
  )
  const [busy, setBusy] = useState(false)
  const [taxYear, setTaxYear] = useState<number>(DEFAULT_TAX_YEAR)
  const [vatChoice, setVatChoice] = useState<{ key: string; value: GbVatSchedule }>()
  const [notice, setNotice] = useState<NoticeState | undefined>()
  const pending = useRef(false)

  const entities = (entitiesQuery.data?.entities ?? []).filter((e) => !e.archivedAt)
  const targetEntityId = selectedEntityId
  const selected = entities.find(entity => entity.id === selectedEntityId)
  const ukVat = selected?.countryCode === 'GB' && selected.vatRegistered
  const scheduleKey = targetEntityId + '/' + taxYear
  const vatSchedule = vatChoice?.key === scheduleKey ? vatChoice.value : undefined
  const monthLabel = new Intl.DateTimeFormat(i18n.language, { month: 'short', timeZone: 'UTC' })
  const detail = selected ? selected.name + ' · ' + selected.countryCode
    : hasEntityParam ? t('compliance.errors.invalid') : t('compliance.allEntities')
  const showDashboard = !mobile || tab !== 'catalogue'
  const manage = () => {
    void open(withFinanceEntityParam(financeSettingsPath('entities'), selectedEntityId || null, entitySelectionInvalid))
  }

  const runAction = async (
    work: () => Promise<string>,
    deadlineError?: (message: string) => void,
  ): Promise<boolean> => {
    if (!dashboard.canUse() || pending.current) return false
    pending.current = true
    setBusy(true)
    setNotice(undefined)
    try {
      setNotice({ kind: 'status', text: await work() })
      dashboard.refetch()
      return true
    } catch (error) {
      const key = complianceErrorKey(error)
      if (deadlineError) {
        // A gateway error on a deadline write says nothing about the national register.
        deadlineError(key === 'unavailable' || key === 'fetchFailed' || key === 'adapterUnavailable'
          ? t('employee.uncertain')
          : t(`compliance.errors.${key}`))
      } else {
        setNotice({ kind: 'error', key })
      }
      return false
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const handleEntityChange = (nextEntityId: string) => {
    const next = new URLSearchParams(params)
    if (nextEntityId) next.set('entityId', nextEntityId)
    else next.delete('entityId')
    setParams(next, { replace: true })
  }

  const handleSeed = () => {
    if (!targetEntityId) return
    void runAction(async () => {
      const res = await seedEntityObligations(api, targetEntityId, taxYear, dashboard.canUse,
        ukVat ? vatSchedule : undefined)
      return t('compliance.status.seeded', { count: res.obligations.length, year: res.taxYear })
    })
  }

  const handleCreate = (
    input: CreateComplianceObligationInput, report: (message: string) => void,
  ) => runAction(async () => {
    await createComplianceObligation(api, input, dashboard.canUse)
    return t('compliance.status.deadlineCreated')
  }, report)
  const handleUpdate = (
    id: string, input: UpdateComplianceObligationInput, report?: (message: string) => void,
  ) => runAction(async () => {
    await updateComplianceObligation(api, id, input, dashboard.canUse)
    return t('compliance.status.deadlineUpdated')
  }, report)
  const handleUpsertMonitor = (input: CreateRegisterMonitorInput) => runAction(async () => {
    await upsertRegisterMonitor(api, input, dashboard.canUse)
    return t('compliance.status.monitorSaved')
  })
  const handleCheckMonitor = (id: string, input: CheckRegisterMonitorInput) => runAction(async () => {
    const res = await checkRegisterMonitor(api, id, input, dashboard.canUse)
    return res.changeEvent
      ? t('compliance.status.checkChanged', { count: res.changeEvent.diffs.length })
      : t('compliance.status.checkUnchanged')
  })
  const handleAcknowledge = (eventId: string) => runAction(async () => {
    await acknowledgeRegisterChange(api, eventId, dashboard.canUse)
    return t('compliance.status.changeAcknowledged')
  })

  const summary = dashboard.data?.summary
  const kpis = summary
    ? [
        { key: 'overdue', value: summary.overdueCount, tone: summary.overdueCount > 0 ? 'danger' : 'default' },
        {
          key: 'dueSoon',
          value: summary.dueWithin30DaysCount,
          tone: summary.dueWithin30DaysCount > 0 ? 'warning' : 'default',
        },
        {
          key: 'changes',
          value: summary.unacknowledgedChangesCount,
          tone: summary.unacknowledgedChangesCount > 0 ? 'warning' : 'default',
        },
        { key: 'monitors', value: summary.activeMonitorsCount, tone: 'default' },
      ] as const
    : []

  return (
    <div className="flex h-full min-h-0 flex-col" data-finance-compliance data-nessie-private>
      <ScreenHeader
        actions={mobile ? [] : [{
          id: 'compliance-entities', label: t('entities.actions.manage'), priority: 1, onSelect: manage,
        }]}
        wrapTitle
        onBack={() => { void open(withFinanceEntityParam('/finance', selectedEntityId || null, entitySelectionInvalid)) }}
        subtitle={mobile ? undefined : t('compliance.subtitle')}
        title={t('compliance.title')}
      />
      <PageBody>
        <div className="grid min-w-0 grid-cols-1 gap-5 [overflow-wrap:anywhere]">
          {showDashboard && <FinanceMobileDisclosure
            label={help('terms.filters') + ' · ' + t('compliance.actions.entityCalendar')} detail={detail}>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <FormField className="finance-field min-w-0 max-w-full md:min-w-[220px]" label={t('compliance.fields.entityFilter')}>
                <Select
                  disabled={busy}
                  value={entitySelectionInvalid ? '__invalid__' : selectedEntityId}
                  onChange={(event) => handleEntityChange(event.target.value)}
                >
                  {entitySelectionInvalid ? (
                    <option value="__invalid__" disabled hidden>{t('compliance.errors.invalid')}</option>
                  ) : null}
                  <option value="">{t('compliance.allEntities')}</option>
                  {entities.map((entity) => (
                    <option key={entity.id} value={entity.id}>{entity.name} ({entity.countryCode})</option>
                  ))}
                </Select>
              </FormField>
              <div className="flex flex-wrap items-end gap-2">
                <FormField className="finance-field min-w-[110px]" label={t('compliance.fields.taxYear')}>
                  <Select
                    disabled={busy}
                    value={String(taxYear)}
                    onChange={(event) => setTaxYear(Number(event.target.value))}
                  >
                    {TAX_YEARS.map((year) => (
                      <option key={year} value={String(year)}>{year}</option>
                    ))}
                  </Select>
                </FormField>
                {ukVat && (
                  <FormField className="finance-field min-w-0 max-w-full" label={t('compliance.vat.periodEnds')}>
                    <Select
                      disabled={busy}
                      value={vatSchedule ?? ''}
                      onChange={event => setVatChoice({ key: scheduleKey, value: event.target.value as GbVatSchedule })}
                    >
                      <option value="" disabled>{t('compliance.vat.check')}</option>
                      {(['jan', 'feb', 'mar'] as const).map((value, start) => (
                        <option key={value} value={value}>
                          {[0, 3, 6, 9].map(offset => monthLabel.format(Date.UTC(taxYear, start + offset, 1))).join(' · ')}
                        </option>
                      ))}
                      <option value="monthly">{t('compliance.cadences.monthly')}</option>
                      <option value="manual">{t('compliance.vat.manual')}</option>
                    </Select>
                  </FormField>
                )}
                <Button
                  disabled={busy || !selected || (ukVat && !vatSchedule) || !dashboard.canUse()}
                  loading={busy}
                  onClick={handleSeed}
                  title={!targetEntityId ? t('compliance.actions.seedSelectEntityHint') : undefined}
                  variant="primary"
                >
                  {t('compliance.actions.seedYear', { year: taxYear })}
                </Button>
              </div>
            </div>
            {!targetEntityId && (
              <p className="text-xs text-[color:var(--tx3)]">{t('compliance.actions.seedSelectEntityHint')}</p>
            )}
            {mobile && <Button disabled={busy} variant="secondary" onClick={manage}>{t('entities.actions.manage')}</Button>}
          </FinanceMobileDisclosure>}

          {notice?.kind === 'status' && (
            <p className="text-sm text-[color:var(--tx)]" role="status">{notice.text}</p>
          )}
          {notice?.kind === 'error' && (
            <p className="text-sm text-[color:var(--danger-text)]" role="alert">
              {t(`compliance.errors.${notice.key}`)}
            </p>
          )}

          {showDashboard && summary && (!mobile || kpis.some(kpi => kpi.value > 0)) && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-compliance-kpis>
              {kpis.filter(kpi => !mobile || kpi.value > 0).map((kpi) => (
                <div key={kpi.key} className="admin-card grid gap-1 p-3">
                  <span className="text-xs text-[color:var(--tx2)]">{t(`compliance.kpis.${kpi.key}`)}</span>
                  <span
                    className={[
                      'text-2xl font-semibold tabular-nums',
                      kpi.tone === 'danger' ? 'text-[color:var(--danger-text)]'
                        : kpi.tone === 'warning' ? 'text-[color:var(--warning-text)]'
                          : 'text-[color:var(--tx)]',
                    ].join(' ')}
                  >
                    {kpi.value}
                  </span>
                </div>
              ))}
            </div>
          )}

          <TabBar
            ariaLabel={t('compliance.title')}
            items={[
              { count: dashboard.data?.obligations.length, label: t('compliance.tabs.deadlines'), value: 'deadlines' },
              { count: dashboard.data?.monitors.length, label: t('compliance.tabs.registers'), value: 'registers' },
              { label: t('compliance.tabs.catalogue'), value: 'catalogue' },
            ]}
            onChange={setTab}
            value={tab}
          />

          {tab === 'catalogue' ? (
            <CountryExportsCataloguePanel />
          ) : entitySelectionInvalid ? (
            <FinanceReadState
              message={t('compliance.errors.invalid')}
              minHeight
              role="alert"
            />
          ) : dashboard.isError ? (
            <FinanceReadState
              message={t(`compliance.errors.${complianceErrorKey(dashboard.error)}`)}
              minHeight
              retry={dashboard.refetch}
              role="alert"
            />
          ) : !dashboard.data || !dashboard.canUse() ? (
            <FinanceReadState />
          ) : tab === 'deadlines' ? (
            <ComplianceDeadlinesPanel
              busy={busy}
              entities={entities}
              obligations={dashboard.data.obligations}
              selectedEntityId={selectedEntityId}
              onCreate={handleCreate}
              onUpdate={handleUpdate}
            />
          ) : (
            <NationalRegistersPanel
              busy={busy}
              entities={entities}
              monitors={dashboard.data.monitors}
              recentChanges={dashboard.data.recentChanges}
              selectedEntityId={selectedEntityId}
              onAcknowledgeChange={handleAcknowledge}
              onCheckMonitor={handleCheckMonitor}
              onUpsertMonitor={handleUpsertMonitor}
            />
          )}
        </div>
      </PageBody>
    </div>
  )
}
