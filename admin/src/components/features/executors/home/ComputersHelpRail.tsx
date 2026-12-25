import { HelpRail } from '../../../shared/HelpRail'
import { PageHelpPassages } from '../../../shared/PageHelpPassages'

/** What a computer is for, who decides what it may do, how it connects, and what the status words mean. */
export const ComputersHelpRail = ({ onClose }: { onClose: () => void }) => (
  <HelpRail id="computers-help-heading" onClose={onClose}><PageHelpPassages topic="computers" /></HelpRail>
)
