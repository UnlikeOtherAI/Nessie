import { HelpRail } from '../../../shared/HelpRail'
import { PageHelpPassages } from '../../../shared/PageHelpPassages'

/** Admin › AI models: who decides what, where models run and what a region costs, and who can choose a level. */
export const ModelsHelpRail = ({ onClose }: { onClose: () => void }) => (
  <HelpRail id="models-help-heading" onClose={onClose}><PageHelpPassages topic="models" /></HelpRail>
)
