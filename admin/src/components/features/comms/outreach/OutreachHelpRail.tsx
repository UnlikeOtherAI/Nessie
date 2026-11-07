import { useTranslation } from 'react-i18next'

import { HelpRail, HelpRailSection, HelpRailTerms } from '../../../shared/HelpRail'
import { FIELD_EXAMPLE } from './outreach-model'

const TERMS = ['batch', 'proposed', 'scheduled', 'sending', 'paused', 'sent', 'unknown', 'skipped', 'marketing',
  'service', 'fields'] as const

/**
 * The Outreach help rail (skills/ui-design/SKILL.md §4): what a batch is, who
 * decides what, where the replies go, and what the status words mean. It never
 * repeats the page.
 */
export const OutreachHelpRail = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('commsOutreach')
  return (
    <HelpRail id="outreach-help" onClose={onClose}>
      <HelpRailSection title={t('help.what.title')}>{t('help.what.body')}</HelpRailSection>
      <HelpRailSection title={t('help.who.title')}>{t('help.who.body')}</HelpRailSection>
      <HelpRailSection title={t('help.replies.title')}>{t('help.replies.body')}</HelpRailSection>
      <HelpRailSection title={t('help.terms.title')}>
        <HelpRailTerms
          terms={TERMS.map((term) => ({ meaning: t(`help.terms.${term}.meaning`, FIELD_EXAMPLE), term: t(`help.terms.${term}.term`) }))}
        />
      </HelpRailSection>
    </HelpRail>
  )
}
