import { useTranslation } from 'react-i18next'

import { ModelsScopeHome } from '../../components/features/inference-models/home/ModelsScopeHome'
import { ModelsTabs, useModelsTab } from '../../components/features/inference-models/home/ModelsTabs'
import { VoiceAudioHome } from '../../components/features/inference-models/home/VoiceAudioHome'
import { AdminScopeNotice } from '../../components/features/settings/AdminScopeNotice'
import type { SettingsTabHostProps } from '../../components/shared/SettingsPanel'
import { useModelsScope } from './useModelsScope'

/**
 * AI models (`/admin/models`): where the organisation's models may run, and
 * how the team the person is working in narrows that — one page with a scope
 * switch rather than a copy on every team's page. Each scope also carries
 * its policy for AI on people's own computers. The models themselves are the
 * instance operator's (Super users › AI models); this page shows the levels
 * they give under the place chosen here.
 *
 * Organisation owners and admins choose the organisation or the current team.
 */
export const ModelsPage = () => {
  const [tab] = useModelsTab()
  return tab === 'audio' ? <VoiceAudioHome /> : <ScopedModelsPage />
}

const ScopedModelsPage = () => {
  const { t } = useTranslation('operations')
  const { resolution, scopeOf, strip } = useModelsScope()
  const host: SettingsTabHostProps = { tabs: <ModelsTabs />, title: t('adminPages.models') }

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
      // A scope is a different decision: its pending choice and its messages
      // belong to the scope they were made in.
      key={option.value}
      scope={scopeOf(scope)}
      scopeStrip={strip}
    />
  )
}
