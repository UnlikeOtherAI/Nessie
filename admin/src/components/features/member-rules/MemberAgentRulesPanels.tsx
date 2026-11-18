import { AgentHoursPanel } from './AgentHoursPanel'
import { AllowedAgentsPanel } from './AllowedAgentsPanel'
import { MemberGuidancePanel, type RulesMember } from './MemberGuidancePanel'

export type { RulesMember } from './MemberGuidancePanel'

/**
 * Guidance, Hours and Agents they may use, in that order, for one member
 * (docs/standards/member-agent-rules.md). Placed beside the Supervision panel
 * in Admin › People; it assumes no work shell, so the family's Parents
 * section places the same three.
 */
export const MemberAgentRulesPanels = ({ member }: { member: RulesMember }) => (
  <>
    <MemberGuidancePanel member={member} />
    <AgentHoursPanel member={member} />
    <AllowedAgentsPanel member={member} />
  </>
)
