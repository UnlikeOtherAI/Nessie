import { useTranslation } from 'react-i18next'

import { HelpRail, HelpRailSection, HelpRailTerms } from '../../../shared/HelpRail'

const TERMS = [
  'channel', 'inbox', 'mine', 'unassigned', 'contact', 'records', 'business', 'location', 'lifecycle',
  'mergeSuggestions', 'savedReplies', 'mailboxes',
] as const

/**
 * The Clients help rail (skills/ui-design/SKILL.md §4): what the section is
 * for, who decides what, and what its words mean. It never repeats the page.
 */
export const ClientsHelpRail = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('comms')
  return (
    <HelpRail id="clients-help" onClose={onClose}>
      <HelpRailSection title={t('setup.help.what.title')}>{t('setup.help.what.body')}</HelpRailSection>
      <HelpRailSection title={t('setup.help.who.title')}>{t('setup.help.who.body')}</HelpRailSection>
      <HelpRailSection title={t('setup.help.terms.title')}>
        <HelpRailTerms
          terms={TERMS.map((term) => ({
            meaning: t(`setup.help.terms.${term}.meaning`),
            term: t(`setup.help.terms.${term}.term`),
          }))}
        />
      </HelpRailSection>
    </HelpRail>
  )
}
