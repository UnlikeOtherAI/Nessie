import type { PageHelpTopic } from '../../../lib/page-help-topics'
import { HelpRail } from '../../shared/HelpRail'
import { PageHelpPassages } from '../../shared/PageHelpPassages'

/**
 * Where the reader stands: getting access (the welcome page, the agreement,
 * the list of projects), inside a security project, on one finding, or in the
 * Architecture section of any other project.
 */
export type DeepTestHelpTopic = 'architecture' | 'finding' | 'project' | 'start'

const TOPICS: Record<DeepTestHelpTopic, PageHelpTopic> = {
  architecture: 'architectureReview', finding: 'securityFinding', project: 'securityProject', start: 'deepTest',
}

/**
 * The help beside a DeepTest screen, cut to what that screen raises: who
 * signs and why identity is checked while getting in, what the scales mean
 * once there are findings to read. Nobody is handed all of it at once.
 */
export const DeepTestHelpRail = ({ onClose, topic }: { onClose: () => void; topic: DeepTestHelpTopic }) => (
  <HelpRail id="deep-test-help-heading" onClose={onClose}><PageHelpPassages topic={TOPICS[topic]} /></HelpRail>
)
