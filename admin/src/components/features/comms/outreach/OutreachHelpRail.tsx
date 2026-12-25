import { HelpRail } from '../../../shared/HelpRail'
import { PageHelpPassages } from '../../../shared/PageHelpPassages'

/** What a batch is, who decides what, where the replies go, and what the status words mean. */
export const OutreachHelpRail = ({ onClose }: { onClose: () => void }) => (
  <HelpRail id="outreach-help" onClose={onClose}><PageHelpPassages topic="outreach" /></HelpRail>
)
