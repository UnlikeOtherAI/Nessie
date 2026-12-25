import { HelpRail } from '../../../shared/HelpRail'
import { PageHelpPassages } from '../../../shared/PageHelpPassages'

/** What a website chat is for, who decides what, and what its words mean. The preview carries the rest. */
export const WebsiteChatHelpRail = ({ onClose }: { onClose: () => void }) => (
  <HelpRail id="website-chat-help" onClose={onClose}><PageHelpPassages topic="websiteChat" /></HelpRail>
)
