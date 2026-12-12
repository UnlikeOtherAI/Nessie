import { useTranslation } from 'react-i18next'

import { HelpRail, HelpRailSection, HelpRailTerms } from '../../../shared/HelpRail'

const TERMS = ['campaign', 'list', 'leftOut', 'sending', 'paused', 'opened', 'unopened', 'clicked', 'bounced',
  'unsubscribedList', 'unsubscribedAll', 'resend', 'followUp', 'template'] as const

/** The signup forms' own words: the form, the confirmation, and where a person stands on the way into a list. */
const FORM_TERMS = ['form', 'embed', 'hostedLink', 'confirmation', 'pending', 'confirmed', 'added', 'blocked'] as const

/**
 * The Newsletter help rail (skills/ui-design/SKILL.md §4): what a campaign is,
 * who decides what, what agents do with the numbers, and what the status
 * words mean. It never repeats the page.
 */
export const NewsletterHelpRail = ({ onClose, topic = 'campaigns' }: {
  onClose: () => void
  /** The campaigns' rail, or the signup forms': the page under one home that the person is on. */
  topic?: 'campaigns' | 'forms'
}) => {
  const { t } = useTranslation('commsNewsletter')
  if (topic === 'forms') {
    return (
      <HelpRail id="newsletter-help" onClose={onClose}>
        <HelpRailSection title={t('forms.help.what.title')}>{t('forms.help.what.body')}</HelpRailSection>
        <HelpRailSection title={t('forms.help.flow.title')}>{t('forms.help.flow.body')}</HelpRailSection>
        <HelpRailSection title={t('forms.help.who.title')}>{t('forms.help.who.body')}</HelpRailSection>
        <HelpRailSection title={t('help.terms.title')}>
          <HelpRailTerms
            terms={FORM_TERMS.map((term) => ({ meaning: t(`forms.help.terms.${term}.meaning`), term: t(`forms.help.terms.${term}.term`) }))}
          />
        </HelpRailSection>
      </HelpRail>
    )
  }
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
