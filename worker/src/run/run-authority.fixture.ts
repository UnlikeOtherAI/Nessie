import assert from 'node:assert/strict'
import { captureActorAuthorityReference, type AuthorizedActionContext } from '@nessie/schemas'
import { fixtureSql } from './execute/run-invocation.fixture.js'

type Scope = { agentId: string; threadId: string; channelId: string;
  principalUserId: string | null; replyPlacement: string | null }

/** Stateful immutable source capture for isolated run-creation tests. */
export const createRunAuthorityFixture = (organizationId: string, externalOrgId: string | null = null,
  tenant: { teamId: string | null; projectId: string | null } = { teamId: null, projectId: null }) => {
  const runs = new Map<string, { pending: boolean; origin: unknown; scope?: Scope }>()
  const checkpoints = new Map<string, string>()
  return {
    checkpoint: (runId: string, checkpointId: string) => {
      assert(runs.has(runId)); assert(!checkpoints.has(checkpointId)); checkpoints.set(checkpointId, runId)
    },
    register: (runId: string, scope?: Scope) => {
      assert(!runs.has(runId)); runs.set(runId, { pending: true, origin: null, scope })
    },
    registerExisting: (runId: string, scope: Scope, actor: AuthorizedActionContext) => {
      assert(!runs.has(runId))
      runs.set(runId, { pending: false, origin: captureActorAuthorityReference(actor), scope })
    },
    execute: (...args: unknown[]): number | undefined => {
      const sql = fixtureSql(args)
      if (!sql.text.includes('SET authorization_origin')) return undefined
      assert(sql.text.includes('authority_capture_pending = true'))
      const [encoded, runId, organization, teamId, agentId, , threadId] = sql.values
      const row = runs.get(String(runId))
      if (!row?.pending || organization !== organizationId || teamId !== tenant.teamId
        || (agentId !== null && row.scope?.agentId !== agentId)
        || (threadId !== null && row.scope?.threadId !== threadId)) return 0
      row.origin = JSON.parse(String(encoded)) as unknown
      row.pending = false
      return 1
    },
    query: (...args: unknown[]) => {
      const sql = fixtureSql(args)
      const continuation = sql.text.includes('SELECT r.agent_id')
      if (!continuation && !sql.text.includes('SELECT r.authorization_origin')) return undefined
      const [runId, orgFilter] = sql.values
      const row = runs.get(String(runId))
      if (!row || (!continuation && orgFilter !== undefined && orgFilter !== organizationId)) return []
      if (continuation && checkpoints.get(String(orgFilter)) !== String(runId)) return []
      if (continuation) return row.scope ? [{ ...row.scope, organizationId,
        authorizationOrigin: structuredClone(row.origin), authorityCapturePending: row.pending }] : []
      return [{ authorization_origin: structuredClone(row.origin), external_org_id: externalOrgId,
        organization_id: organizationId, project_id: tenant.projectId, team_id: tenant.teamId,
        agent_id: row.scope?.agentId ?? null, thread_id: row.scope?.threadId ?? null }]
    },
  }
}
