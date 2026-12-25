import { HelpRail } from '../../shared/HelpRail'
import { PageHelpPassages } from '../../shared/PageHelpPassages'

/** What a template is, how a change reaches teams, what the safety check does and what the status words mean. */
export const TemplatesHelp = ({ onClose }: { onClose: () => void }) => (
  <HelpRail id="agent-templates-help" onClose={onClose}><PageHelpPassages topic="templates" /></HelpRail>
)
