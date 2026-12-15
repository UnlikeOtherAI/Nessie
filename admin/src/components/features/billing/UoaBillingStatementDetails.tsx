import { useTranslation } from 'react-i18next'
import type { BillingStatementV2 } from '@unlikeotherai/billing-statement-protocol'
import { SectionLabel } from '../../primitives/SectionLabel'
import { Row } from '../../shared/RowList'
import { EmptyLine, FlatList } from './UoaBillingStatementParts'

/** Customer charges only; UOA keeps the provider's raw metering evidence private. */
export const UoaBillingStatementDetails = ({ statement }: { statement: BillingStatementV2 }) => {
  const { t } = useTranslation('billing')
  const serviceNames = new Map(statement.services.map((service) => [service.product, service.display_name]))

  return (
    <>
      <section className="mt-8">
        <SectionLabel as="h2" className="mb-1" size="sm">{t('details.lineItems')}</SectionLabel>
        {statement.commercial_lines.length === 0 ? <EmptyLine>{t('details.noLineItems')}</EmptyLine> : (
          <FlatList>
            {statement.commercial_lines.map((line) => (
              <Row key={line.id} title={<span className="whitespace-normal break-words">{line.label}</span>}
                trailing={<span className="font-mono text-[color:var(--tx)]">{line.amount.display}</span>}>
                <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">{line.detail}</span>
              </Row>
            ))}
          </FlatList>
        )}
      </section>
      <section className="mt-8">
        <SectionLabel as="h2" className="mb-1" size="sm">{t('cycles.usageCharges')}</SectionLabel>
        {statement.usage.lines.length === 0 ? <EmptyLine>{t('details.noMeteredUsage')}</EmptyLine> : (
          <FlatList>
            {statement.usage.lines.map((line) => (
              <Row key={line.id}
                subtitle={t('details.billedBy', { product: line.attribution.billing_product })}
                title={serviceNames.get(line.attribution.billing_product) ?? line.attribution.billing_product}
                trailing={<span className="text-sm text-[color:var(--tx2)]">
                  {line.customer_charge?.display ?? t('cycles.chargeUnconfirmed')}
                </span>} />
            ))}
          </FlatList>
        )}
      </section>
      {statement.usage.user_totals.length > 0 && (
        <section className="mt-8">
          <SectionLabel as="h2" className="mb-1" size="sm">{t('details.people')}</SectionLabel>
          <FlatList>
            {statement.usage.user_totals.map((user) => (
              <Row key={user.user_id} subtitle={user.name ? user.email : undefined}
                title={user.name ?? user.email}
                trailing={<span className="text-sm text-[color:var(--tx2)]">
                  {user.charges.map((charge) => charge.usage_charge.display).join(' · ')}
                </span>} />
            ))}
          </FlatList>
        </section>
      )}
    </>
  )
}
