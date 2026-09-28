import type { AgentRecord, AgentTriggerRecord } from '../../../lib/api-client'
import { AGENT_ONLY_TRIGGER_TYPES } from './trigger-config'

/**
 * Which agents hold triggers, mirroring the server's `resolveAgentTriggerHolder`
 * (`@nessie/team-admin` personal-assistant-triggers.ts): every ordinary agent,
 * and the Personal Assistant, whose triggers are each their author's own. No
 * other built-in agent holds any (`createAgentTrigger` refuses a global agent,
 * and the routes answer "not found"), so nothing offers one a Triggers section.
 */
export const holdsTriggers = (agent: Pick<AgentRecord, 'agentKind' | 'systemManaged'>): boolean =>
  agent.systemManaged !== true || agent.agentKind === 'personal_assistant'

/**
 * Whether an agent may hold the agent-only types. The Personal Assistant may
 * not: they start work in a project channel, and its triggers post into their
 * author's own PA conversation (server: `personalAssistantTriggerTypeRefusal`).
 */
export const holdsAgentOnlyTriggerTypes = (agent?: Pick<AgentRecord, 'agentKind'>): boolean =>
  agent?.agentKind !== 'personal_assistant'

/**
 * The agents a trigger of this type may wake: for an agent-only type, every
 * one but the Personal Assistant. The editor offers, and falls back to, only
 * these, so a board column's or a folder's doorway never lands on the PA.
 */
export const agentsForTriggerType = (
  agents: AgentRecord[],
  type: AgentTriggerRecord['type'],
): AgentRecord[] =>
  AGENT_ONLY_TRIGGER_TYPES.includes(type) ? agents.filter((agent) => holdsAgentOnlyTriggerTypes(agent)) : agents
