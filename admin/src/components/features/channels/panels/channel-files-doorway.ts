import type { AgentDocumentsResponse } from '@nessie/schemas'
import type { AgentRecord } from '../../../../lib/api-client'
import { agentAdvancedSurfaces } from '../../agents/page/agent-page-tabs'

type DoorwayAgent = Pick<AgentRecord, 'id' | 'systemManaged'>

/**
 * Whether an agent keeps documents a person can browse on its page. A built-in
 * agent — the Personal Assistant, the Designer — does not: its page opens
 * Access alone, so there is nothing to link to.
 */
export const hasDocumentsHome = (agent: DoorwayAgent): boolean =>
  agentAdvancedSurfaces(agent).includes('documents')

/**
 * The agent page's Documents surface, for a reader who may open it. Null until
 * the documents read has said so, and null when it refuses: the Files tab
 * never draws a link that would arrive at a refusal.
 */
export const agentDocumentsPath = (
  agent: DoorwayAgent,
  documents: AgentDocumentsResponse | undefined,
): string | null =>
  hasDocumentsHome(agent) && documents?.space?.canRead === true
    ? `/admin/agents/${agent.id}?tab=documents`
    : null
