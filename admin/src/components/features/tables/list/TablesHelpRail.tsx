import { useTranslation } from 'react-i18next'
import { HelpRail, HelpRailSection } from '../../../shared/HelpRail'

const SECTIONS = ['whatIs', 'spreadsheets', 'who', 'agents', 'kept'] as const

/**
 * What a table is for, how it differs from a spreadsheet, who can use one,
 * how an agent works with it and where it is kept — never what the page
 * already says. docs/plans/2026-11-17-team-databases/interface.md → "Help rail"
 */
export const TablesHelpRail = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('tables')
  return (
    <HelpRail id="tables-help-heading" onClose={onClose}>
      {SECTIONS.map((section) => (
        <HelpRailSection key={section} title={t(`help.${section}.title`)}>{t(`help.${section}.body`)}</HelpRailSection>
      ))}
    </HelpRail>
  )
}
