import { HelpRail } from '../../../shared/HelpRail'
import { PageHelpPassages } from '../../../shared/PageHelpPassages'

/** What the Clients section is for, who decides what, and what its words mean. */
export const ClientsHelpRail = ({ onClose }: { onClose: () => void }) => (
  <HelpRail id="clients-help" onClose={onClose}><PageHelpPassages topic="clients" /></HelpRail>
)
