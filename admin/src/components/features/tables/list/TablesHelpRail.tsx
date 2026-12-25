import { HelpRail } from '../../../shared/HelpRail'
import { PageHelpPassages } from '../../../shared/PageHelpPassages'

/**
 * What a table is for, who can use one and where it is kept.
 * docs/plans/2026-11-17-team-databases/interface.md → "Help rail"
 */
export const TablesHelpRail = ({ onClose }: { onClose: () => void }) => (
  <HelpRail id="tables-help-heading" onClose={onClose}><PageHelpPassages topic="tables" /></HelpRail>
)
