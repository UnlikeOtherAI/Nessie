import { useTranslation } from 'react-i18next'

import { InstallationModelLevels } from '../../components/features/model-tiers/InstallationModelLevels'
import { PageBody } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { SuperAdminGate } from '../../components/shared/SuperAdminGate'

/**
 * Advanced › Default model levels (`/admin/advanced/model-levels`): the levels
 * every organisation on this installation starts from — Basic to Premium, the
 * model behind each, and what credits buy on it. Instance operator only.
 */
export const ModelLevelsPage = () => {
  const { t } = useTranslation('agentSetup')
  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader eyebrow={t('installation.eyebrow')} title={t('installation.title')} />
      <SuperAdminGate>
        <PageBody>
          <InstallationModelLevels />
        </PageBody>
      </SuperAdminGate>
    </section>
  )
}
