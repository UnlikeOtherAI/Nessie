import assert from 'node:assert/strict'
import { captureActorAuthorityReference, type AuthorizedActionContext } from '@nessie/schemas'
import { fixtureSql } from './execute/run-invocation.fixture.js'

type Scope = { agentId: string; threadId: string; channelId: string;
  principalUserId: string | null; replyPlacement: string | null }
type Launch = { triggerMessageId?: string; continuationOfRunId?: string }
type Ingress = Pick<Scope, 'agentId' | 'threadId' | 'channelId' | 'principalUserId'>
  & { messageId: string; userId: string }

/** Stateful immutable source capture for isolated run-creation tests. */
export const createRunAuthorityFixture = (organizationId: string, externalOrgId: string | null = null,
  tenant: { teamId: string | null; projectId: string | null } = { teamId: null, projectId: null }) => {
  const runs = new Map<string, { pending: boolean; origin: unknown; scope?: Scope; launch?: Launch }>()
  const checkpoints = new Map<string, string>()
  const ingress = new Map<string, Ingress>()
  const verifiedRuns = new Set<string>()
  return {
    checkpoint: (runId: string, checkpointId: string) => {
      assert(runs.has(runId)); assert(!checkpoints.has(checkpointId)); checkpoints.set(checkpointId, runId)
    },
    register: (runId: string, scope?: Scope, launch?: Launch) => {
      assert(!runs.has(runId)); runs.set(runId, { pending: true, origin: null, scope, launch })
    },
    registerExisting: (runId: string, scope: Scope, actor: AuthorizedActionContext) => {
      assert(!runs.has(runId))
      runs.set(runId, { pending: false, origin: captureActorAuthorityReference(actor), scope })
    },
    seedVerifiedAdmission: (runId: string) => {
      assert.equal(runs.get(runId)?.pending, false, 'only an existing captured run can have prior admission')
      verifiedRuns.add(runId)
    },
    seedIngress: (source: Ingress) => {
      assert(!ingress.has(source.messageId))
      ingress.set(source.messageId, source)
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
      if (sql.text.includes('AS "taskSetParentCurrent"')) {
        const [runId, agentId, threadId] = sql.values.slice(-3)
        const row = runs.get(String(runId))
        const scope = row?.scope
        if (!scope || scope.agentId !== agentId || scope.threadId !== threadId) return []
        const parent = row.launch?.continuationOfRunId
        const source = row.launch?.triggerMessageId ? ingress.get(row.launch.triggerMessageId) : undefined
        const allowed = verifiedRuns.has(String(runId))
          || Boolean(parent && parent !== runId && verifiedRuns.has(parent))
          || Boolean(source && source.agentId === agentId && source.threadId === threadId
            && source.channelId === scope.channelId && source.principalUserId === scope.principalUserId)
        return [{ allowed, taskSetParentCurrent: true }]
      }
      if (sql.text.includes('INSERT INTO independent_run_admission_receipts')) {
        const [verified, target] = sql.values
        const runId = sql.values.at(-1)
        if (!runs.has(String(runId)) || target !== 'queue') return []
        if (verified === true) verifiedRuns.add(String(runId))
        return [{ run_id: runId }]
      }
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
