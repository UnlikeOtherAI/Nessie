import { useTranslation } from 'react-i18next'

import { HelpRail, HelpRailSection, HelpRailTerms } from '../../../shared/HelpRail'

const TERMS = ['bubble', 'panel', 'key', 'domains', 'responder', 'folders', 'handover', 'autoReplies'] as const

/**
 * The website chat page's help rail (skills/ui-design/SKILL.md §4): what
 * the thing is for, who decides what, and what its words mean. The page's
 * own sentences and the preview carry the rest, so this never repeats them.
 */
export const WebsiteChatHelpRail = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('websiteChat')
  return (
    <HelpRail id="website-chat-help" onClose={onClose}>
      <HelpRailSection title={t('help.what.title')}>{t('help.what.body')}</HelpRailSection>
      <HelpRailSection title={t('help.who.title')}>{t('help.who.body')}</HelpRailSection>
      <HelpRailSection title={t('help.terms.title')}>
        <HelpRailTerms
          terms={TERMS.map((term) => ({
            meaning: t(`help.terms.${term}.meaning`),
            term: t(`help.terms.${term}.term`),
          }))}
        />
      </HelpRailSection>
    </HelpRail>
  )
}
