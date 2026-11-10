import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Notice } from '../../primitives/Notice'
import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import { EmptyState } from '../../shared/EmptyState'
import { ListToolbar } from '../../shared/ListToolbar'
import { Section } from '../../shared/PageBody'
import { ModelPriceDetails, ModelPriceSummary } from './ModelPriceDetails'
import { modelTierName, residencyName, type Translate } from './tier-copy'
import { modelId, type CatalogueModel, type ModelTest } from './tier-plan-catalogue'

export type TierPlanCatalogueProps = {
  /** Why the model list could not be read, when it could not. */
  error?: string
  loading: boolean
  /** This page of the models the search found. */
  models: readonly CatalogueModel[]
  onQueryChange: (query: string) => void
  onTest: (model: CatalogueModel) => void
  /** False where payment collection is off for the team the prices are quoted for. */
  paymentCollectionEnabled?: boolean
  query: string
  /** How many models the search found, across every page. */
  total: number
}

/** A test's answer as one sentence named by its model; the provider's own words stay verbatim. */
const testSentence = (
  model: CatalogueModel,
  test: Extract<ModelTest, { kind: 'result' }>,
  t: Translate,
): string => {
  const seconds = (Math.round(test.latencyMs / 100) / 10).toFixed(1)
  if (test.ok) {
    return test.message
      ? t('models.testWorks', { model: model.displayName, reply: test.message, seconds })
      : t('models.testWorksNoReply', { model: model.displayName, seconds })
  }
  return test.message
    ? t('models.testFailed', { message: test.message, model: model.displayName, provider: model.providerDisplayName })
    : t('models.testFailedNoReason', { model: model.displayName, provider: model.providerDisplayName })
}

/**
 * Super users › AI models › All models: every model this Nessie can run. It
 * is where the operator finds what to put on a tier — where a model is
 * hosted, which tiers already use it, what it costs, and whether it answers.
 * Nothing here is switched on or off: a model is used only through a tier.
 */
export const TierPlanCatalogue = ({
  error, loading, models, onQueryChange, onTest, paymentCollectionEnabled, query, total,
}: TierPlanCatalogueProps) => {
  const { t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const testing = models.some((model) => model.test?.kind === 'testing')
  const results = models.flatMap((model) => model.test?.kind === 'result' ? [{ model, test: model.test }] : [])
  const searching = query.trim().length > 0

  const hostedIn = (model: CatalogueModel) =>
    model.hostingRegion ? t(`regions.${model.hostingRegion}`) : t('catalogue.regionUnknown')
  const usedBy = (model: CatalogueModel) => model.uses.length === 0 ? null : (
    <ul className="grid gap-0.5 text-xs text-[color:var(--tx2)]">
      {model.uses.map((use) => (
        <li key={`${use.residency}-${use.tier}`}>
          {t('catalogue.use', { residency: residencyName(use.residency, tiersT), tier: modelTierName(use.tier, tiersT) })}
        </li>
      ))}
    </ul>
  )

  const columns: DataTableColumn<CatalogueModel>[] = [
    {
      header: t('models.table.model'),
      key: 'model',
      render: (model) => (
        <div className="min-w-0">
          {/* The name is what the row is about, so it wraps rather than truncates. */}
          <div className="break-all text-sm font-medium text-[color:var(--tx)]">{model.model}</div>
          {/* While the table is narrow the folded columns read here, each on its own line under the name. */}
          <div className="mt-0.5 grid justify-items-start gap-0.5 text-xs text-[color:var(--tx3)] @3xl:hidden">
            <span>{model.providerDisplayName} · {hostedIn(model)}</span>
            {/* Folded, the column heading is gone, so the list says what it is. */}
            {model.uses.length > 0 ? <span className="mt-1 font-medium">{t('catalogue.usedBy')}</span> : null}
            {usedBy(model)}
          </div>
          <ModelPriceSummary row={model} />
        </div>
      ),
    },
    {
      header: t('models.table.provider'),
      hideWhenNarrow: true,
      key: 'provider',
      render: (model) => (
        <div className="grid gap-0.5">
          <span className="text-xs text-[color:var(--tx2)]">{model.providerDisplayName}</span>
          <span className="text-xs text-[color:var(--tx3)]">{hostedIn(model)}</span>
        </div>
      ),
      width: '10rem',
    },
    {
      header: t('catalogue.usedBy'),
      hideWhenNarrow: true,
      key: 'usedBy',
      // Nothing is drawn for a model no tier uses: the column reads as the models people are on.
      render: usedBy,
      width: '13rem',
    },
    {
      header: t('models.table.test'),
      key: 'test',
      render: (model) => (
        <div className="grid justify-items-start gap-0.5">
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={testing}
            onClick={() => onTest(model)}
            type="button"
          >
            {model.test?.kind === 'testing' ? t('models.testing') : t('models.table.test')}
          </button>
          {model.test?.kind === 'result' ? (
            <span className={`block text-xs leading-4 ${model.test.ok ? 'text-[color:var(--tx3)]' : 'text-[color:var(--danger-text)]'}`}>
              {t(model.test.ok ? 'models.markWorks' : 'models.markFailed')}
            </span>
          ) : null}
        </div>
      ),
      width: '5rem',
    },
  ]

  return (
    <Section description={t('catalogue.intro')} title={t('catalogue.title')}>
      <ListToolbar
        count={loading || error ? undefined : t(searching ? 'models.matching' : 'models.count', { count: total })}
        search={{
          label: t('models.find'),
          onChange: onQueryChange,
          placeholder: t('catalogue.findPlaceholder'),
          value: query,
        }}
      />
      {/* A test's answer reads here in full, named by its model; the row keeps a short mark. */}
      {results.map(({ model, test }) => (
        <Notice key={modelId(model)} role="status" size="sm" tone={test.ok ? 'success' : 'danger'}>
          {testSentence(model, test, t)}
        </Notice>
      ))}
      {error ? <Notice role="alert" size="sm" tone="danger">{error}</Notice> : null}
      <p className="text-xs text-[color:var(--tx3)]">{t('pricing.scope')}</p>
      {paymentCollectionEnabled === false ? (
        <p className="text-xs text-[color:var(--tx2)]">{t('pricing.noCollection')}</p>
      ) : null}
      {error ? null : (
        <DataTable
          columns={columns}
          empty={<EmptyState>{searching ? t('models.noMatches') : t('models.noModels')}</EmptyState>}
          expandable={false}
          isRowExpanded={(model) => expanded.has(modelId(model))}
          label={t('models.table.label')}
          layout="fixed"
          loading={loading}
          onRowClick={(model) => setExpanded((current) => {
            const next = new Set(current)
            if (next.has(modelId(model))) next.delete(modelId(model))
            else next.add(modelId(model))
            return next
          })}
          renderRowDetails={(model) => <ModelPriceDetails row={model} />}
          rowActionLabel={(model) => t(expanded.has(modelId(model)) ? 'pricing.collapse' : 'pricing.expand',
            { model: model.model })}
          rowKey={modelId}
          rows={[...models]}
        />
      )}
    </Section>
  )
}
