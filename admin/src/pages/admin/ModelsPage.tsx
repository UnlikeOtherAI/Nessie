import { useTranslation } from 'react-i18next'

import { ModelsScopeHome } from '../../components/features/inference-models/home/ModelsScopeHome'
import { AdminScopeNotice } from '../../components/features/settings/AdminScopeNotice'
import type { SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { useModelsScope } from './useModelsScope'
import { useToolGroupEvaluationWebMcp } from '../../components/features/inference-models/useToolGroupEvaluationWebMcp'

/**
 * AI models (`/admin/models`): which of the deployment's models the
 * organisation offers, and how the team the person is working in narrows
 * that — one page with a scope switch rather than a copy on every team's
 * page. Each scope also carries its simple choices and its policy for AI on
 * people's own computers; the organisation carries the model profiles.
 *
 * Organisation owners and admins choose the organisation or the current team.
 * Both use the same catalogue and test controls.
 */
export const ModelsPage = () => {
  const { t } = useTranslation('operations')
  const { isOrganizationAdmin, resolution, scopeOf, strip } = useModelsScope()
  useToolGroupEvaluationWebMcp(isOrganizationAdmin && resolution.status === 'ready')
  const host: SettingsTabHostProps = { tabs: strip, title: t('adminPages.models') }

  if (resolution.status !== 'ready') {
    return (
      <AdminScopeNotice
        host={host}
        refusal={t('adminPages.modelsRefusal')}
        resolution={resolution}
        title={t('adminPages.models')}
      />
    )
  }

  const { option, scope } = resolution
  return (
    <ModelsScopeHome
      // A scope is a different list: its test results, its pending switch and
      // its messages belong to the list they were made in.
      key={option.value}
      scope={scopeOf(scope)}
      scopeStrip={strip}
      scopeValue={option.value}
      {...(isOrganizationAdmin ? {} : { testUnavailableReason: t('adminPages.modelTestRefusal') })}
    />
  )
}
