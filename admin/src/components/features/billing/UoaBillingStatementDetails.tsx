import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  BillingConnectedServiceUsage,
  BillingPortfolioOrigin,
  BillingPortfolioUser,
  BillingStatementV2,
} from '@unlikeotherai/billing-statement-protocol'
import { useTabParam } from '../../../navigation/useTabParam'
import { billingUsageUnitLabel } from '../../../facades/billing/presentation'
import { TabBar } from '../../primitives/TabBar'
import { Pill } from '../../primitives/Pill'
import { SectionLabel } from '../../primitives/SectionLabel'
import { Row } from '../../shared/RowList'

import { EmptyLine, FlatList, MetricTile } from './UoaBillingStatementParts'
import { ProvidersTab } from './UoaBillingProviderUsage'

const PortfolioOrigin = ({
  origin,
}: {
  origin: BillingPortfolioOrigin
}) => {
  const { t } = useTranslation('billing')
  return (
  <div className="rounded-md bg-[color:var(--overlay-weak)] p-3">
    <div className="flex items-start justify-between gap-3">
      <div>
        <div className="text-sm font-semibold text-[color:var(--tx)]">
          {origin.display_name}
        </div>
        <div className="mt-1 text-xs text-[color:var(--tx2)]">
          {origin.call_share.display}
        </div>
      </div>
      {origin.is_statement_product && (
        <Pill size="sm" tone="outline">{t('details.thisApp')}</Pill>
      )}
    </div>
    <div className="mt-2 grid gap-1 text-xs text-[color:var(--tx2)]">
      {origin.usage.map((usage) => (
        <div key={usage.usage_unit}>{usage.display}</div>
      ))}
      {origin.provider_costs.map((cost) => (
        <div key={cost.currency}>{cost.display}</div>
      ))}
    </div>
  </div>
  )
}

const PortfolioUser = ({ user }: { user: BillingPortfolioUser }) => {
  const { t } = useTranslation('billing')
  return (
  <div className="rounded-md bg-[color:var(--overlay-weak)] p-3">
    <div className="flex items-start justify-between gap-3">
      <div>
        <div className="text-sm font-semibold text-[color:var(--tx)]">
          {user.display_name}
        </div>
        {user.email && (
          <div className="mt-0.5 text-xs text-[color:var(--tx2)]">
            {user.email}
          </div>
        )}
      </div>
      <div className="text-right text-xs text-[color:var(--tx2)]">
        <div>{user.call_share.display}</div>
        <div className="mt-0.5">{t('details.calls', { count: Number(user.calls) })}</div>
      </div>
    </div>
    <div className="mt-2 grid gap-1 text-xs text-[color:var(--tx2)]">
      {user.usage.map((usage) => (
        <div key={usage.usage_unit}>{usage.display}</div>
      ))}
      {user.provider_costs.map((cost) => (
        <div key={cost.currency}>{cost.display}</div>
      ))}
    </div>
  </div>
  )
}

/** One row of the "Products" tab — a connected-service usage accordion entry. */
const ProductRow = ({
  isOpen,
  onToggle,
  service,
}: {
  isOpen: boolean
  onToggle: () => void
  service: BillingConnectedServiceUsage
}) => {
  const { t } = useTranslation('billing')
  return (
  <Row
    onClick={onToggle}
    subtitle={`${t(`details.access.${service.access}`)} · ${t('cancellation.directUsers', {
      count: service.direct_user_count,
    })}`}
    title={service.display_name}
    trailing={(
      <>
        <span className="text-sm text-[color:var(--tx2)]">
          {t('details.calls', { count: Number(service.totals.calls) })}
        </span>
        <span className="text-[color:var(--tx3)]">{isOpen ? '︿' : '﹀'}</span>
      </>
    )}
  >
    {isOpen && (
      <div className="mt-3 grid gap-4">
        <div className="flex flex-wrap gap-2">
          <MetricTile label={t('details.teamCalls')} value={service.totals.calls} />
          {service.totals.usage.map((usage) => (
            <MetricTile key={usage.usage_unit} label={t('details.usage')} value={usage.display} />
          ))}
          {service.totals.provider_costs.map((cost) => (
            <MetricTile
              key={cost.currency}
              label={t('details.rawProviderCost')}
              value={cost.display}
            />
          ))}
        </div>
        {service.origins.length > 0 && (
          <div>
            <SectionLabel size="sm">{t('details.usageOrigin')}</SectionLabel>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {service.origins.map((origin) => (
                <PortfolioOrigin key={origin.product ?? origin.display_name} origin={origin} />
              ))}
            </div>
          </div>
        )}
        {service.users.length > 0 && (
          <div>
            <SectionLabel size="sm">{t('details.teamMembers')}</SectionLabel>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {service.users.map((user) => (
                <PortfolioUser key={user.user_id ?? user.display_name} user={user} />
              ))}
            </div>
          </div>
        )}
        <p className="text-xs text-[color:var(--tx2)]">{service.description}</p>
      </div>
    )}
  </Row>
  )
}

const ProductsTab = ({ statement }: { statement: BillingStatementV2 }) => {
  const { t } = useTranslation('billing')
  const [open, setOpen] = useState<string | null>(null)
  const services = statement.connected_service_usage.services
  if (services.length === 0) {
    return <EmptyLine>{t('details.noServiceActivity')}</EmptyLine>
  }
  return (
    <FlatList>
      {services.map((service) => (
        <ProductRow
          isOpen={open === service.billing_product}
          key={service.billing_product}
          onToggle={() => setOpen(open === service.billing_product ? null : service.billing_product)}
          service={service}
        />
      ))}
    </FlatList>
  )
}

/** One row of the "People" tab, with a per-service split derived from the
 * connected-service-usage portfolio (real fields, just recombined by user). */
const PersonRow = ({
  isOpen,
  onToggle,
  productsUsed,
  user,
}: {
  isOpen: boolean
  onToggle: () => void
  productsUsed: Array<{ name: string; value: string }>
  user: BillingStatementV2['usage']['user_totals'][number]
}) => {
  const { t } = useTranslation('billing')
  return (
  <Row
    onClick={onToggle}
    subtitle={user.name ? user.email : undefined}
    title={user.name ?? user.email}
    trailing={(
      <>
        <span className="text-sm text-[color:var(--tx2)]">
          {t('details.calls', { count: Number(user.calls) })}
        </span>
        <span className="text-[color:var(--tx3)]">{isOpen ? '︿' : '﹀'}</span>
      </>
    )}
  >
    {isOpen && (
      <div className="mt-3 grid gap-4">
        <div className="flex flex-wrap gap-2">
          {user.usage.map((usage) => (
            <MetricTile
              key={usage.usage_unit}
              label={billingUsageUnitLabel(usage.usage_unit, t)}
              value={t('details.rawBilled', {
                raw: usage.raw_units,
                billable: usage.billable_units,
              })}
            />
          ))}
          {user.costs.map((cost) => (
            <MetricTile
              key={cost.currency}
              label={t('details.totalMarkup')}
              value={`${cost.usage_charge.display} · ${cost.markup.display}`}
            />
          ))}
        </div>
        {productsUsed.length > 0 && (
          <div>
            <SectionLabel size="sm">{t('details.productsUsed')}</SectionLabel>
            <div className="mt-2 grid gap-1 text-xs text-[color:var(--tx2)]">
              {productsUsed.map((item) => (
                <div className="flex justify-between gap-3" key={item.name}>
                  <span>{item.name}</span>
                  <span>{item.value}</span>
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

const PeopleTab = ({ statement }: { statement: BillingStatementV2 }) => {
  const { t } = useTranslation('billing')
  const [open, setOpen] = useState<string | null>(null)
  const users = statement.usage.user_totals
  const productsByUser = useMemo(() => {
    const map = new Map<string, Array<{ name: string; value: string }>>()
    for (const service of statement.connected_service_usage.services) {
      for (const user of service.users) {
        if (!user.user_id) continue
        const existing = map.get(user.user_id) ?? []
        existing.push({ name: service.display_name, value: user.call_share.display })
        map.set(user.user_id, existing)
      }
    }
    return map
  }, [statement.connected_service_usage.services])

  if (users.length === 0) {
    return <EmptyLine>{t('details.noUserUsage')}</EmptyLine>
  }
  return (
    <FlatList>
      {users.map((user) => (
        <PersonRow
          isOpen={open === user.user_id}
          key={user.user_id}
          onToggle={() => setOpen(open === user.user_id ? null : user.user_id)}
          productsUsed={productsByUser.get(user.user_id) ?? []}
          user={user}
        />
      ))}
    </FlatList>
  )
}

type UsageTab = 'people' | 'products' | 'providers'

const USAGE_TABS: readonly UsageTab[] = ['products', 'people', 'providers']

export const UoaBillingStatementDetails = ({
  statement,
}: {
  statement: BillingStatementV2
}) => {
  const { t } = useTranslation('billing')
  const [tab, setTab] = useTabParam('usage-tab', USAGE_TABS, 'products')

  return (
    <>
      <div className="mt-8">
        <h2 className="mb-1 text-[17px] font-semibold text-[color:var(--tx)]">
          {t('details.lineItems')}
        </h2>
        <div className="mt-2">
          {statement.commercial_lines.length === 0 ? (
            <EmptyLine>{t('details.noLineItems')}</EmptyLine>
          ) : (
            <FlatList>
              {statement.commercial_lines.map((line) => (
                <Row
                  key={line.id}
                  subtitle={line.detail}
                  title={line.label}
                  trailing={
                    <span className="font-mono text-[color:var(--tx)]">
                      {line.amount.display}
                    </span>
                  }
                />
              ))}
            </FlatList>
          )}
        </div>
      </div>

      <div className="mt-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[17px] font-semibold text-[color:var(--tx)]">
            {t('details.usage')}
          </h2>
          <TabBar
            ariaLabel={t('details.usageBreakdown')}
            idPrefix="uoa-billing-usage"
            items={[
              { label: t('details.products'), value: 'products' },
              { label: t('details.people'), value: 'people' },
              { label: t('details.providers'), value: 'providers' },
            ]}
            onChange={setTab}
            role="tablist"
            size="sm"
            value={tab}
          />
        </div>
        <div className="mt-3">
          {tab === 'products' && <ProductsTab statement={statement} />}
          {tab === 'people' && <PeopleTab statement={statement} />}
          {tab === 'providers' && <ProvidersTab statement={statement} />}
        </div>
      </div>
    </>
  )
}
