import { ModelsHomeScreen } from '../../components/features/inference-models/home/ModelsHomeScreen'
import { useModelsTab } from '../../components/features/inference-models/home/ModelsTabs'
import { VoiceAudioHome } from '../../components/features/inference-models/home/VoiceAudioHome'

/**
 * AI models (`/admin/models`): where the organisation's models may run and
 * how the team the person is working in narrows that, on one page for
 * everybody. An organisation owner or admin changes both in place; anybody
 * else reads what applies to their team and whom to ask. Each level also
 * carries its policy for AI on people's own computers. The models themselves
 * are the instance operator's (Super users › AI models); this page shows the
 * levels they give the team.
 */
export const ModelsPage = () => {
  const [tab] = useModelsTab()
  return tab === 'audio' ? <VoiceAudioHome /> : <ModelsHomeScreen />
}
