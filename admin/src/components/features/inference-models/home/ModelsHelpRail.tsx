import { MODEL_RESIDENCY_SURCHARGE_PERCENT } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { HelpRail, HelpRailGuideLink, HelpRailSection, HelpRailTerms } from '../../../shared/HelpRail'
import { MODELS_GUIDE_HREF } from '../../model-tiers/tier-copy'

/**
 * The side column of Admin › AI models: who decides what, what each place
 * means and why a region costs more, what requiring the settings does, who
 * can choose a level, what Thinking is, and what the own-computers switch
 * allows. It never repeats the page.
 */
export const ModelsHelpRail = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('aiModels')
  return (
    <HelpRail id="models-help-heading" onClose={onClose}>
      <HelpRailSection title={t('help.home.whoDecides')}>{t('help.home.whoDecidesText')}</HelpRailSection>
      <HelpRailSection title={t('help.home.residency')}>{t('help.home.residencyText')}</HelpRailSection>
      <HelpRailSection title={t('help.home.require')}>{t('help.home.requireText')}</HelpRailSection>
      <HelpRailSection title={t('help.home.surcharge')}>
        {t('help.home.surchargeText', { percent: MODEL_RESIDENCY_SURCHARGE_PERCENT.us })}
      </HelpRailSection>
      <HelpRailSection title={t('help.home.differences')}>{t('help.home.differencesText')}</HelpRailSection>
      <HelpRailSection title={t('help.home.levels')}>{t('help.home.levelsText')}</HelpRailSection>
      <HelpRailSection title={t('help.home.access')}>{t('help.home.accessText')}</HelpRailSection>
      <HelpRailSection title={t('help.home.thinking')}>{t('help.home.thinkingText')}</HelpRailSection>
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
