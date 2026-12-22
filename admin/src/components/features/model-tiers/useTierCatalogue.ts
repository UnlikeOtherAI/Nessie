import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useModelCustomerPrices } from '../../../facades/inference-models/customer-pricing'
import { useTestDeploymentModel } from '../../../facades/inference-models/hooks'
import { useSaveModelTierPlan, type ModelTierPlanSettings } from '../../../facades/inference-models/tiers'
import { useTabParam } from '../../../navigation/useTabParam'
import { useToasts } from '../../../providers/ToastProvider'
import { filterCatalogue, modelId, pageOf, type CatalogueModel, type ModelTest } from './tier-plan-catalogue'
import type { TierPlanScreenProps } from './TierPlanScreen'
import { TIER_PLAN_TABS } from './useTierEditor'

const DEFAULT_PAGE_SIZE = 25
// The catalogue's page belongs to the search it was read under.
const PAGE_PARAMS = ['page'] as const

const wholeNumber = (value: string | null, fallback: number): number => {
  const parsed = Number(value)
  return value !== null && Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback
}

/**
 * The plan once it has loaded, over its facades: the tab, the catalogue's
 * search and page live in the address, so a reload and Back land where the
 * operator was; a test is a real, billed call and its answer stays on the
 * page it was made on.
 */
export const useTierCatalogue = (settings: ModelTierPlanSettings, native = false) => {
  const { t } = useTranslation('aiModels')
  const { t: commonT } = useTranslation('common')
  const { pushToast } = useToasts()
  const save = useSaveModelTierPlan()
  const testModel = useTestDeploymentModel()
  const [tab, selectTab, , updateSearch] = useTabParam('tab', TIER_PLAN_TABS, 'global', { clears: PAGE_PARAMS })
  const [searchParams] = useSearchParams()
  const [tests, setTests] = useState<Record<string, ModelTest>>({})

  const [failure, fail] = useState('')
  const query = searchParams.get('model') ?? ''
  const pageSize = wholeNumber(searchParams.get('limit'), DEFAULT_PAGE_SIZE) || DEFAULT_PAGE_SIZE
  const found = filterCatalogue(settings.choices ?? [], query)
  const page = pageOf(found, wholeNumber(searchParams.get('page'), 0), pageSize)
  const prices = useModelCustomerPrices(tab === 'models' ? page.rows : [])

  const setParam = (changes: Record<string, string | null>) => updateSearch(next => {
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
  })

  const onTest = (model: Pick<CatalogueModel, 'model' | 'provider'>) => {
    fail('')
    const id = modelId(model)
    setTests((current) => ({ ...current, [id]: { kind: 'testing' } }))
    testModel.mutate(
      { model: model.model, provider: model.provider },
      {
        onError: (error) => {
          setTests((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)))
          const message = formErrorMessage(error, t('models.testFailedToSend'))
          if (native) fail(message)
          else pushToast({ body: message, title: t('plan.title') })
        },
        onSuccess: (result) => setTests((current) => ({
          ...current,
          [id]: {
            kind: 'result',
            latencyMs: result.latencyMs,
            message: (result.ok ? result.reply : result.failure?.message) ?? '',
            ok: result.ok,
          },
        })),
      },
    )
  }

  const models = page.rows.map((choice) => {
    const pricing = prices.data?.models.find((price) =>
      price.provider === choice.provider && price.model === choice.model)
    const test = tests[modelId(choice)]
    return {
      ...choice,
      ...(pricing ? { pricing } : { pricingState: prices.isLoading ? 'loading' as const : 'unavailable' as const }),
      ...(test ? { test } : {}),
    }
  })

  const catalogue: TierPlanScreenProps['catalogue'] = {
    canNext: page.page < page.pageCount - 1,
    canPrevious: page.page > 0,
    ...(settings.choices === null
      ? { error: settings.catalogueError?.message ?? t('plan.catalogueUnavailable') } : {}),
    label: page.total === 0
      ? commonT('pagination.emptyOf', { total: 0 })
      : commonT('pagination.rangeOf', { end: page.end, start: page.start, total: page.total }),
    loading: false,
    models,
    onPageChange: (next) => setParam({ page: next > 0 ? String(next) : null }),
    onPageSizeChange: (size) => setParam({
      limit: size === DEFAULT_PAGE_SIZE ? null : String(size), page: null,
    }),
    onQueryChange: (value) => setParam({ model: value || null, page: null }),
    onTest,
    page: page.page,
    pageCount: page.pageCount,
    pageSize,
    ...(prices.data ? { paymentCollectionEnabled: prices.data.paymentCollectionEnabled } : {}),
    query,
    total: page.total,
  }
  const onSave: TierPlanScreenProps['onSave'] = plan => save.mutateAsync({ value: plan })
  return { catalogue, failure, tab, selectTab, onSave }
}
