import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { useToolGroupEvaluationWebMcp } from '../../components/features/inference-models/useToolGroupEvaluationWebMcp'
import {
  filterCatalogue,
  modelId,
  pageOf,
  type CatalogueModel,
  type ModelTest,
} from '../../components/features/model-tiers/tier-plan-catalogue'
import { TIER_PLAN_TABS, TierPlanScreen } from '../../components/features/model-tiers/TierPlanScreen'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { SuperAdminGate, useIsSuperAdmin } from '../../components/shared/SuperAdminGate'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { useModelCustomerPrices } from '../../facades/inference-models/customer-pricing'
import { useTestDeploymentModel } from '../../facades/inference-models/hooks'
import {
  useModelTierPlan,
  useSaveModelTierPlan,
  type ModelTierPlanSettings,
} from '../../facades/inference-models/tiers'
import { useTabParam } from '../../navigation/useTabParam'
import { useToasts } from '../../providers/ToastProvider'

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
const Plan = ({ settings }: { settings: ModelTierPlanSettings }) => {
  const { t } = useTranslation('aiModels')
  const { t: commonT } = useTranslation('common')
  const { pushToast } = useToasts()
  const save = useSaveModelTierPlan()
  const testModel = useTestDeploymentModel()
  const [tab, selectTab] = useTabParam('tab', TIER_PLAN_TABS, 'global', { clears: PAGE_PARAMS })
  const [searchParams, setSearchParams] = useSearchParams()
  const [tests, setTests] = useState<Record<string, ModelTest>>({})

  const query = searchParams.get('model') ?? ''
  const pageSize = wholeNumber(searchParams.get('limit'), DEFAULT_PAGE_SIZE) || DEFAULT_PAGE_SIZE
  const found = filterCatalogue(settings.choices ?? [], query)
  const page = pageOf(found, wholeNumber(searchParams.get('page'), 0), pageSize)
  const prices = useModelCustomerPrices(tab === 'models' ? page.rows : [])

  const setParam = (changes: Record<string, string | null>) => setSearchParams((current) => {
    const next = new URLSearchParams(current)
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    return next
  }, { replace: true })

  const onTest = (model: Pick<CatalogueModel, 'model' | 'provider'>) => {
    const id = modelId(model)
    setTests((current) => ({ ...current, [id]: { kind: 'testing' } }))
    testModel.mutate(
      { model: model.model, provider: model.provider },
      {
        onError: (error) => {
          setTests((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)))
          pushToast({ body: formErrorMessage(error, t('models.testFailedToSend')), title: t('plan.title') })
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

  return (
    <TierPlanScreen
      catalogue={{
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
      }}
      onSave={(plan) => save.mutateAsync({ value: plan })}
      onTabChange={selectTab}
      settings={settings}
      tab={tab}
    />
  )
}

/**
 * Super users › AI models (`/admin/advanced/models`): the installation's
 * plan — which model answers for each of the six tiers, and how hard it
 * thinks, under each residency — and every model there is to choose from.
 * Instance operator only: nobody else chooses a model, and an organisation
 * chooses only where its models may run (Admin › AI models).
 */
export const SuperModelsPage = () => {
  const { t } = useTranslation('aiModels')
  const isSuperAdmin = useIsSuperAdmin()
  const settings = useModelTierPlan(isSuperAdmin)
  useToolGroupEvaluationWebMcp(isSuperAdmin && settings.data !== undefined)

  if (settings.data) return <Plan settings={settings.data} />
  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('plan.title')} />
      <SuperAdminGate>
        <PageBody>
          <QueryState errorLabel={t('plan.loadFailed')} loadingLabel={t('plan.loading')} query={settings}>
            {() => null}
          </QueryState>
        </PageBody>
      </SuperAdminGate>
    </section>
  )
}
