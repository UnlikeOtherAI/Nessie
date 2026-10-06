import { useTranslation } from 'react-i18next'

import { HelpRail, HelpRailGuideLink, HelpRailSection, HelpRailTerms } from '../../../shared/HelpRail'
import type { ModelsScope } from './models-home-model'

export const MODELS_GUIDE_HREF = 'https://nessie.works/docs/ai-models'

/**
 * The side column of Admin › AI models: who decides what, where the
 * organisation ends and the team begins, what the two settings rows are for,
 * and what the status words mean. It never repeats the page.
 */
export const ModelsHelpRail = ({ onClose, scope }: { onClose: () => void; scope: ModelsScope }) => {
  const { t } = useTranslation('aiModels')
  return (
    <HelpRail id="models-help-heading" onClose={onClose}>
      <HelpRailSection title={t('help.home.whoDecides')}>
        {scope.kind === 'organisation'
          ? t('help.home.whoDecidesOrganisation')
          : t('help.home.whoDecidesTeam', { team: scope.teamName })}
      </HelpRailSection>
      <HelpRailSection title={t('help.home.hosting')}>{t('help.home.hostingText')}</HelpRailSection>
      <HelpRailSection title={t('help.home.choicesAndProfiles')}>{t('help.home.choicesAndProfilesText')}</HelpRailSection>
      <HelpRailSection title={t('help.home.ownComputers')}>{t('help.home.ownComputersText')}</HelpRailSection>
      <HelpRailSection title={t('help.home.words')}>
        <HelpRailTerms
          terms={[
            { meaning: t('help.home.onMeaning'), term: t('help.home.on') },
            { meaning: t('help.home.offMeaning'), term: t('help.home.offWord') },
            { meaning: t('help.home.hostingMeaning'), term: t('help.home.hostingWord') },
            { meaning: t('help.home.inUseMeaning'), term: t('help.home.inUse') },
            { meaning: t('help.home.testMeaning'), term: t('help.home.test') },
          ]}
        />
      </HelpRailSection>
      <HelpRailGuideLink href={MODELS_GUIDE_HREF} />
    </HelpRail>
  )
}
