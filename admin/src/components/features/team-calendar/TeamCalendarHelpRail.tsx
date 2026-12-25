import { HelpRail } from '../../shared/HelpRail'
import { PageHelpPassages } from '../../shared/PageHelpPassages'

/** The Calendar's help: the words of its guide on nessie.works, so the page and the website say the same thing. */
export const TeamCalendarHelpRail = ({ onClose }: { onClose: () => void }) => (
  <HelpRail id="team-calendar-help" onClose={onClose}><PageHelpPassages topic="calendar" /></HelpRail>
)
