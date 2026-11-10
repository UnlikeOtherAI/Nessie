import { useTranslation } from 'react-i18next'

import { HelpRail, HelpRailGuideLink, HelpRailSection, HelpRailTerms } from '../../../shared/HelpRail'
import { MODELS_GUIDE_HREF } from '../../model-tiers/TierPlanScreen'
import type { ModelsScope } from './models-home-model'

/**
 * The side column of Admin › AI models: who decides what, what each place
 * models may run means, what the levels are, and what the own-computers
 * switch allows. It never repeats the page.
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
      <HelpRailSection title={t('help.home.residency')}>{t('help.home.residencyText')}</HelpRailSection>
      <HelpRailSection title={t('help.home.levels')}>{t('help.home.levelsText')}</HelpRailSection>
      <HelpRailSection title={t('help.home.ownComputers')}>{t('help.home.ownComputersText')}</HelpRailSection>
      <HelpRailSection title={t('help.home.words')}>
        <HelpRailTerms
          terms={[
            { meaning: t('help.home.levelMeaning'), term: t('help.home.level') },
            { meaning: t('help.home.runsOnMeaning'), term: t('help.home.runsOn') },
            { meaning: t('help.home.ownModelMeaning'), term: t('help.home.ownModel') },
          ]}
        />
      </HelpRailSection>
      <HelpRailGuideLink href={MODELS_GUIDE_HREF} />
    </HelpRail>
  )
}
