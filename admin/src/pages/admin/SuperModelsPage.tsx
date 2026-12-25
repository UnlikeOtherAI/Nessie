import { useTranslation } from 'react-i18next'
import { useToolGroupEvaluationWebMcp } from '../../components/features/inference-models/useToolGroupEvaluationWebMcp'
import { TierPlanScreen } from '../../components/features/model-tiers/TierPlanScreen'
import { useTierCatalogue } from '../../components/features/model-tiers/useTierCatalogue'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { SuperAdminGate, useIsSuperAdmin } from '../../components/shared/SuperAdminGate'
import { useModelTierPlan, type ModelTierPlanSettings } from '../../facades/inference-models/tiers'

const Plan = ({ settings }: { settings: ModelTierPlanSettings }) => {
  const { catalogue, onSave, selectTab, tab } = useTierCatalogue(settings)
  return <TierPlanScreen catalogue={catalogue} onSave={onSave} onTabChange={selectTab} settings={settings} tab={tab} />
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
