import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import { modelPriceDetails, modelPriceSummary } from '../../../components/features/model-tiers/model-price-copy'
import { testSentence } from '../../../components/features/model-tiers/model-test-sentence'
import { modelTierName, residencyName } from '../../../components/features/model-tiers/tier-copy'
import { modelId, modelUses } from '../../../components/features/model-tiers/tier-plan-catalogue'
import type { PlanDraft } from '../../../components/features/model-tiers/tier-plan-draft'
import type { TierPlanScreenProps } from '../../../components/features/model-tiers/TierPlanScreen'
import { AdminContent, useAdminList } from './AdminContent'

type Props = AdminPublisher & AdminScreen & {
  catalogue: TierPlanScreenProps['catalogue']
  failure: string
  draft: PlanDraft
}

export function TierCatalogue({ catalogue, draft, failure, items: tabs, ...screen }: Props) {
  const { t, i18n } = useTranslation('aiModels')
  const { t: tiers } = useTranslation('modelTiers')
  const { t: common } = useTranslation('common')
  const { footer } = useAdminList()
  const [selected, select] = useState<string>()
  const close = () => select(undefined)
  const { models, query, error, total } = catalogue
  const search = 'query-' + query
  const items: AdminItem[] = [...tabs,
    { id: 'intro', kind: 'row', label: t('catalogue.intro'),
      detail: t(query ? 'models.matching' : 'models.count', { count: total }) },
    { id: search, form: 'catalogue', kind: 'field', label: t('models.find'), value: query,
      placeholder: t('catalogue.findPlaceholder'), limit: 500 },
    { id: 'search', form: 'catalogue', kind: 'submit', label: t('models.find'),
      run: values => catalogue.onQueryChange(values[search]!) },
    { id: 'scope', kind: 'notice', label: t('pricing.scope') },
  ]
  if (catalogue.paymentCollectionEnabled === false) items.push({ id: 'payments', kind: 'notice',
    label: t('pricing.noCollection') })
  if (failure) items.push({ id: 'failure', kind: 'notice', tone: 'danger', label: failure })
  if (error) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: error })
  else if (!models.length) items.push({ id: 'none', kind: 'empty', label: t(query ? 'models.noMatches' : 'models.noModels') })
  const testing = models.some(model => model.test?.kind === 'testing')
  const details: AdminItem[] = []
  let heading = ''
  if (!error) for (const [index, choice] of models.entries()) {
    const key = modelId(choice)
    const model = { ...choice, uses: modelUses(draft, choice) }
    const region = model.hostingRegion ? t(`regions.${model.hostingRegion}`) : t('catalogue.regionUnknown')
    const uses = model.uses.map(use => t('catalogue.use', { residency: residencyName(use.residency, tiers),
      tier: modelTierName(use.tier, tiers) }))
    const summary = [model.providerDisplayName + ' · ' + region, modelPriceSummary(choice, t, i18n.language), ...uses]
    items.push({ id: 'model-' + index, kind: 'row', label: model.model, detail: summary.join('\n'), run: () => select(key) })
    const test: AdminItem = { id: 'test-' + index, kind: 'button', disabled: testing,
      label: t(model.test?.kind === 'testing' ? 'models.testing' : 'models.table.test'),
      run: () => catalogue.onTest(model) }
    items.push(test)
    if (model.test?.kind === 'result') items.push({ id: 'result-' + index, kind: 'notice',
      tone: model.test.ok ? 'success' : 'danger', label: testSentence(model, model.test, t) })
    if (selected !== key) continue
    heading = model.model
    const price = modelPriceDetails(choice, t, i18n.language)
    details.push({ id: 'name', kind: 'row', label: t('pricing.modelName'), detail: choice.displayName },
      { id: 'provider', kind: 'row', label: t('pricing.providerId'), detail: choice.provider },
      { id: 'heading', kind: 'row', label: t('pricing.heading'), detail: price.base.length ? undefined : price.reason })
    price.base.forEach((part, i) => details.push({ id: 'base-' + i, kind: 'row', label: part.label, detail: part.value }))
    price.dimensions.forEach((part, i) => details.push({ id: 'dimension-' + i, kind: 'row', label: part.label,
      detail: [part.value, part.conditions, part.note].filter(Boolean).join('\n') }))
    details.push({ id: 'estimate', kind: 'notice', label: t('pricing.estimate') },
      { id: 'close', kind: 'button', label: common('close'), run: close })
  }
  if (!error) items.push(...footer(catalogue, true))
  return <AdminContent {...screen} items={items}
    sheet={heading ? { title: heading, close, items: details } : undefined} />
}
