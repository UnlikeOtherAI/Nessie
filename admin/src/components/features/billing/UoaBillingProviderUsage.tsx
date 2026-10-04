import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BillingStatementV2 } from '@unlikeotherai/billing-statement-protocol'
import { Row } from '../../shared/RowList'
import { EmptyLine, FlatList, MetricTile } from './UoaBillingStatementParts'

/** UOA-authored line charges and measured units stay exact; no client rating or sum. */
export const ProvidersTab = ({ statement }: { statement: BillingStatementV2 }) => {
  const { t } = useTranslation('billing')
  const [open, setOpen] = useState<string | null>(null)
  const serviceNames = new Map(statement.services.map((service) => [service.product, service.display_name]))

  if (statement.usage.lines.length === 0) {
    return <EmptyLine>{t('details.noMeteredUsage')}</EmptyLine>
  }

  return (
    <FlatList>
      {statement.usage.lines.map((line) => (
        <Row
          key={line.id}
          onClick={() => setOpen(open === line.id ? null : line.id)}
          subtitle={t('details.billedBy', { product: line.attribution.billing_product })}
          title={serviceNames.get(line.attribution.billing_product) ?? line.service_id}
          trailing={<span className="text-sm text-[color:var(--tx2)]">
            {line.customer_charge?.display ?? t('details.calls', { count: line.calls })}
          </span>}
        >
          {open === line.id && (
            <div className="mt-3 flex flex-wrap gap-2">
              <MetricTile label={t('details.callsLabel')} value={line.calls} />
              <MetricTile label={line.usage_unit} value={line.raw_units.total} />
              <MetricTile
                label={t('details.calledThrough')}
                value={serviceNames.get(line.attribution.caller_product) ?? line.attribution.caller_product}
              />
              <MetricTile
                label={t('details.usageOrigin')}
                value={serviceNames.get(line.attribution.origin_product) ?? line.attribution.origin_product}
              />
              {line.customer_charge && (
                <MetricTile label={t('details.usageCharge')} value={line.customer_charge.display} />
              )}
            </div>
          )}
        </Row>
      ))}
    </FlatList>
  )
}
