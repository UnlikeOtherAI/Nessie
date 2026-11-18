import { useTranslation } from 'react-i18next'

import { HelpRail, HelpRailSection, HelpRailTerms } from '../../shared/HelpRail'

/**
 * The Agent templates rail: what a template is, how a change reaches teams,
 * what the safety check does and what the status words mean. It explains; it
 * never repeats the page.
 */
export const TemplatesHelp = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('agentStore')
  return (
    <HelpRail id="agent-templates-help" onClose={onClose}>
      <HelpRailSection title={t('templates.help.whatTitle')}>{t('templates.help.what')}</HelpRailSection>
      <HelpRailSection title={t('templates.help.changeTitle')}>{t('templates.help.change')}</HelpRailSection>
      <HelpRailSection title={t('templates.help.checkTitle')}>{t('templates.help.check')}</HelpRailSection>
      <HelpRailSection title={t('templates.help.packageTitle')}>{t('templates.help.package')}</HelpRailSection>
      <HelpRailSection title={t('templates.help.wordsTitle')}>
        <HelpRailTerms terms={[
          { meaning: t('templates.help.words.shipped'), term: t('templates.state.shipped') },
          { meaning: t('templates.help.words.published'), term: t('templates.help.words.publishedTerm') },
          { meaning: t('templates.help.words.changes'), term: t('templates.state.changes') },
          { meaning: t('templates.help.words.notOffered'), term: t('templates.state.not_offered') },
        ]} />
      </HelpRailSection>
    </HelpRail>
  )
}
