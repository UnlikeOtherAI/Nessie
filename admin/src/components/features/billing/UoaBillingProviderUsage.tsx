import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BillingStatementV2 } from '@unlikeotherai/billing-statement-protocol'
import { billingUsageUnitLabel } from '../../../facades/billing/presentation'
import { SectionLabel } from '../../primitives/SectionLabel'
import { Row } from '../../shared/RowList'
import { EmptyLine, FlatList, MetricTile } from './UoaBillingStatementParts'

const formatAmount = (amount: number, currency: string, locale: string): string => {
  try {
    return new Intl.NumberFormat(locale, { currency, style: 'currency' }).format(amount)
  } catch {
    return `${amount.toFixed(2)} ${currency}`
  }
}

/**
 * Nessie's billing/caller/origin product attribution — the real, closest
 * analog to the prototype's per-AI-provider (gemini/deepseek/serper)
 * breakdown. That literal per-vendor granularity has no field anywhere in
 * `billing-statement-protocol` and cannot be shown for real; this groups the
 * real `usage.lines` by `attribution.billing_product` instead.
 */
type ProviderGroup = {
  billedBy: string
  calls: number
  calledThrough: Array<{ callerProduct: string; lines: number }>
  charges: Map<string, { base: number; markup: number; total: number }>
  providerCosts: Map<string, number>
  units: Map<string, { billable: number; raw: number }>
}

const groupByBillingProduct = (
  statement: BillingStatementV2,
): ProviderGroup[] => {
  const groups = new Map<string, ProviderGroup>()
  for (const line of statement.usage.lines) {
    const key = line.attribution.billing_product
    const group: ProviderGroup = groups.get(key) ?? {
      billedBy: key,
      calledThrough: [],
      calls: 0,
      charges: new Map(),
      providerCosts: new Map(),
      units: new Map(),
    }
    group.calls += Number(line.calls)

    const callerProduct = line.attribution.caller_product
    const existingCaller = group.calledThrough.find((c) => c.callerProduct === callerProduct)
    if (existingCaller) existingCaller.lines += 1
    else group.calledThrough.push({ callerProduct, lines: 1 })

    const unit = group.units.get(line.usage_unit) ?? { billable: 0, raw: 0 }
    unit.raw += Number(line.raw_units.total)
    unit.billable += Number(line.billable_units.total)
    group.units.set(line.usage_unit, unit)

    if (line.provider_cost) {
      const currency = line.provider_cost.currency
      group.providerCosts.set(
        currency,
        (group.providerCosts.get(currency) ?? 0) + Number(line.provider_cost.amount),
      )
    }
    if (line.rated_charge) {
      const currency = line.rated_charge.total.currency
      const existing = group.charges.get(currency) ?? { base: 0, markup: 0, total: 0 }
      existing.base += Number(line.rated_charge.base.amount)
      existing.markup += Number(line.rated_charge.markup.amount)
      existing.total += Number(line.rated_charge.total.amount)
      group.charges.set(currency, existing)
    }
    groups.set(key, group)
  }
  return [...groups.values()]
}

const ProviderRow = ({
  group,
  isOpen,
  onToggle,
  serviceName,
}: {
  group: ProviderGroup
  isOpen: boolean
  onToggle: () => void
  serviceName: string
}) => {
  const { t, i18n } = useTranslation('billing')
  const locale = i18n.resolvedLanguage ?? 'en-GB'
  const totalCurrency = [...group.charges.keys()][0]
  const totalCharge = totalCurrency ? group.charges.get(totalCurrency) : undefined
  return (
    <Row
      onClick={onToggle}
      subtitle={t('details.billedBy', { product: group.billedBy })}
      title={serviceName}
      trailing={(
        <>
          <span className="text-sm text-[color:var(--tx2)]">
            {totalCharge && totalCurrency
              ? formatAmount(totalCharge.total, totalCurrency, locale)
              : t('details.calls', { count: group.calls })}
          </span>
          <span className="text-[color:var(--tx3)]">{isOpen ? '︿' : '﹀'}</span>
        </>
      )}
    >
      {isOpen && (
        <div className="mt-3 grid gap-4">
          <div className="flex flex-wrap gap-2">
            <MetricTile label={t('details.callsLabel')} value={String(group.calls)} />
            {[...group.units.entries()].map(([unit, totals]) => (
              <MetricTile
                key={unit}
                label={t('details.rawBilledUnit', { unit: billingUsageUnitLabel(unit, t) })}
                value={`${totals.raw} / ${totals.billable}`}
              />
            ))}
            {[...group.charges.entries()].map(([currency, charge]) => (
              <MetricTile
                key={currency}
                label={t('details.baseMarkup')}
                value={`${formatAmount(charge.base, currency, locale)} · ${formatAmount(
                  charge.markup, currency, locale,
                )}`}
              />
            ))}
          </div>
          {group.calledThrough.length > 0 && (
            <div>
              <SectionLabel size="sm">{t('details.calledThrough')}</SectionLabel>
              <div className="mt-2 grid gap-1 text-xs text-[color:var(--tx2)]">
                {group.calledThrough.map((caller) => (
                  <div className="flex justify-between gap-3" key={caller.callerProduct}>
                    <span>{caller.callerProduct}</span>
                    <span>{t('details.linesOf', {
                      lines: caller.lines,
                      total: group.calledThrough.reduce((n, c) => n + c.lines, 0),
                    })}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Row>
  )
}

export const ProvidersTab = ({ statement }: { statement: BillingStatementV2 }) => {
  const { t } = useTranslation('billing')
  const [open, setOpen] = useState<string | null>(null)
  const groups = useMemo(() => groupByBillingProduct(statement), [statement])
  const serviceNames = useMemo(
    () => new Map(statement.services.map((service) => [service.product, service.display_name])),
    [statement.services],
  )

  if (groups.length === 0) {
    return <EmptyLine>{t('details.noMeteredUsage')}</EmptyLine>
  }

  return (
    <>
      <p className="mb-3 text-xs text-[color:var(--tx3)]">
        {t('details.providerGrouping')}
      </p>
      <FlatList>
        {groups.map((group) => (
          <ProviderRow
            group={group}
            isOpen={open === group.billedBy}
            key={group.billedBy}
            onToggle={() => setOpen(open === group.billedBy ? null : group.billedBy)}
            serviceName={serviceNames.get(group.billedBy) ?? group.billedBy}
          />
        ))}
      </FlatList>
    </>
  )
}
