import { useTranslation } from 'react-i18next'
import { PageBody } from '../../../shared/PageBody'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { LocalDictationSection } from '../../channels/LocalDictationSetup'
import { ModelsTabs } from './ModelsTabs'

/** Audio settings belong to this installation, regardless of organisation scope. */
export const VoiceAudioHome = () => {
  const { t } = useTranslation('operations')
  return <>
    <ScreenHeader title={t('adminPages.models')} />
    <PageBody>
      <ModelsTabs />
      <LocalDictationSection />
    </PageBody>
  </>
}
