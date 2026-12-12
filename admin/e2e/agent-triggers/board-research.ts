import { ApiClientError } from '@nessie/client-core'
import type { AgentTriggerRecord } from '../../src/lib/api-client'

const TEAM = '60000000-0000-4000-8000-000000000010'
const COORDINATOR = '60000000-0000-4000-8000-000000000004'
export const RESEARCH_READ = '60000000-0000-4000-8000-000000000801'
export const RESEARCH_WRITE = '60000000-0000-4000-8000-000000000802'
const SAVED = '60000000-0000-4000-8000-000000000003'
let saved: AgentTriggerRecord | null = null

/** Bounded reads behind the real rule editor; no model, agent or access write. */
export const researchGet = (url: URL, trigger: AgentTriggerRecord): unknown => {
  if (url.pathname === `/api/v1/workflows/agents/${trigger.agentId}/triggers`) return saved ? [saved] : []
  if (url.pathname === `/api/v1/workflows/agents/${COORDINATOR}/triggers`) return [{ ...trigger,
    id: '60000000-0000-4000-8000-000000000020', agentId: COORDINATOR, name: 'Review sourced research',
    config: { ...trigger.config, pickup: { assignOnPickup: true,
      columnIds: ['60000000-0000-4000-8000-000000000015'] } },
  }]
  if (url.pathname === '/api/v1/integrations/products/deep-crm/agent-tools') return {
    agentId: trigger.agentId, agentKind: 'shared', viewerCanGrant: true, viewerCanEdit: true,
    teams: [{ teamId: TEAM, teamName: 'Engineering', instanceId: '60000000-0000-4000-8000-000000000803',
      lastSyncedAt: '2026-11-10T09:00:00.000Z', counts: { tools: 2, enabled: 2, explicit: 0 },
      groups: [{ id: 'research', label: 'Research', order: 1, counts: { tools: 2, enabled: 2 }, tools: [
        { registryEntryId: RESEARCH_READ, name: 'fixture_company_read', exposedName: 'mcp_fixture_company_read',
          description: 'Read sourced company research', access: 'standard', enabled: true, stale: false, readOnly: true },
        { registryEntryId: RESEARCH_WRITE, name: 'fixture_note_save', exposedName: 'mcp_fixture_note_save',
          description: 'Save a sourced company note', access: 'standard', enabled: true, stale: false, readOnly: false },
      ] }],
    }],
  }
  return undefined
}


/** Only the bounded browser fixture simulates a transient original-authority refusal. */
const refuseResearchCreate = (params: URLSearchParams, attempts: number) => {
  if (params.get('research-refusal') === 'unavailable' && attempts === 1) {
    throw new ApiClientError('Original sponsor authority is unavailable', 'BOARD_RESEARCH_AUTHORITY_REFUSED', 503,
      { reason: 'unavailable' })
  }
}

/** Record only fixture requests and return the same saved rule through the ordinary Schedule reads. */
export const researchPost = (path: string, body: Record<string, unknown>, params: URLSearchParams,
  state: { posted: Array<{ body: unknown; path: string }> }, trigger: AgentTriggerRecord) => {
  state.posted.push({ path, body })
  if (path === `/api/v1/workflows/triggers/${SAVED}/pause` || path === `/api/v1/workflows/triggers/${SAVED}/resume`) {
    if (!saved) throw new Error('Create the fixture rule first.')
    const enabled = path.endsWith('/resume')
    saved = { ...saved, enabled, status: enabled ? 'active' : 'paused' }
    return saved
  }
  if (path !== `/api/v1/workflows/agents/${trigger.agentId}/triggers`) throw new Error(`Unexpected research fixture write: ${path}`)
  refuseResearchCreate(params, state.posted.length)
  const config = body.config as Record<string, unknown>
  const pickup = config.pickup as { assignOnPickup: boolean; columns: Array<{ id: string }> }
  saved = { ...trigger, ...body, id: SAVED, config: { ...config,
    pickup: { assignOnPickup: pickup.assignOnPickup, columnIds: pickup.columns.map(column => column.id) } },
  } as AgentTriggerRecord
  return saved
}
