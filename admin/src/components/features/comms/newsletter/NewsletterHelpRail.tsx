import { useTranslation } from 'react-i18next'

import { HelpRail, HelpRailSection, HelpRailTerms } from '../../../shared/HelpRail'

const TERMS = ['campaign', 'list', 'leftOut', 'sending', 'paused', 'opened', 'unopened', 'clicked', 'bounced',
  'unsubscribedList', 'unsubscribedAll', 'resend', 'followUp', 'template'] as const

/**
 * The Newsletter help rail (skills/ui-design/SKILL.md §4): what a campaign is,
 * who decides what, what agents do with the numbers, and what the status
 * words mean. It never repeats the page.
 */
export const NewsletterHelpRail = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('commsNewsletter')
  return (
    <HelpRail id="newsletter-help" onClose={onClose}>
      <HelpRailSection title={t('help.what.title')}>{t('help.what.body')}</HelpRailSection>
      <HelpRailSection title={t('help.who.title')}>{t('help.who.body')}</HelpRailSection>
      <HelpRailSection title={t('help.agents.title')}>{t('help.agents.body')}</HelpRailSection>
      <HelpRailSection title={t('help.terms.title')}>
        <HelpRailTerms
          terms={TERMS.map((term) => ({ meaning: t(`help.terms.${term}.meaning`), term: t(`help.terms.${term}.term`) }))}
        />
      </HelpRailSection>
    </HelpRail>
  )
}
