import { Prisma, type PrismaClient, type AgentLocalInferenceBinding, type LocalInferenceHost,
  type Executor, type ExecutorTeamAccess, type ExecutorPersonalInferenceDelegation, type LocalInferenceResource,
  type ScopedSetting, type ModelSubscriptionAgentGrant, type Team, type Agent } from '@prisma/client'
import { decodePrismaJsonRow, LOCAL_INFERENCE_ENABLED_SETTING_KEY } from '@nessie/runtime'
import { isPersonalInferenceBuiltin, type UoaSessionIdentity } from '@nessie/schemas'

export type AvailabilityPageAgent = Pick<Agent, 'id' | 'localInferenceBindingId' | 'ownerUserId' | 'provider' | 'model'
  | 'teamId' | 'visibility' | 'systemManaged' | 'agentKind' | 'systemSlug'>
type UserSource = { id: string; uoaSub: string | null; tokenVersion: number; member: boolean }
export type AvailabilityPageFacts = {
  grants: ModelSubscriptionAgentGrant[]; bindings: AgentLocalInferenceBinding[]; hosts: LocalInferenceHost[]
  executors: Executor[]; shares: ExecutorTeamAccess[]; delegations: ExecutorPersonalInferenceDelegation[]
  resources: LocalInferenceResource[]; settings: ScopedSetting[]; teams: Team[]; users: UserSource[]
  organization: { externalOrgId: string | null } | null
  teamMembers: Array<{ teamId: string; userId: string }>; occupied: Array<{ id: string; count: number }>
  signIns: Array<{ userId: string; teamId: string; identities: UoaSessionIdentity[] }>
}

/** All rows are bounded by this entitled page, its referenced hosts and its effective owners.
 * Each source table is read once, including grants, shares, settings and open-sign-in candidates.
 * JSON-valued inventories and source envelopes are never recursively renamed or interpreted.
 */
export const readAvailabilityPageFacts = async (
  prisma: PrismaClient, agents: readonly AvailabilityPageAgent[],
  input: { organizationId: string; callerUserId?: string | null; selectedTeamId?: string | null },
): Promise<AvailabilityPageFacts> => {
  const requested = agents.map(agent => ({ id: agent.id, bindingId: agent.localInferenceBindingId,
    ownerUserId: agent.ownerUserId, teamId: agent.teamId,
    builtin: agent.systemManaged && isPersonalInferenceBuiltin(agent), systemManaged: agent.systemManaged }))
  const rows = await prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
    WITH requested AS (
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(requested)}::jsonb)
        AS r(id uuid, "bindingId" uuid, "ownerUserId" uuid, "teamId" uuid, builtin boolean, "systemManaged" boolean)
    ), grants AS MATERIALIZED (
      SELECT g.* FROM model_subscription_agent_grants g JOIN requested r ON r.id = g.agent_id AND r.builtin
        WHERE g.organization_id = ${input.organizationId}::uuid AND g.scope_user_id = ${input.callerUserId ?? ''}
    ), effective AS MATERIALIZED (
      SELECT r.id, CASE WHEN r."systemManaged" THEN g.local_inference_binding_id ELSE r."bindingId" END AS binding_id,
        CASE WHEN r."systemManaged" THEN ${input.callerUserId ?? null}::uuid ELSE r."ownerUserId" END AS user_id,
        CASE WHEN r."systemManaged" THEN ${input.selectedTeamId ?? null}::uuid ELSE r."teamId" END AS team_id,
        CASE WHEN r."systemManaged" THEN ${input.callerUserId ?? ''} ELSE '' END AS scope_user_id
      FROM requested r LEFT JOIN grants g ON g.agent_id = r.id
    ), bindings AS MATERIALIZED (
      SELECT b.* FROM agent_local_inference_bindings b JOIN effective e
        ON b.id = e.binding_id AND b.agent_id = e.id AND b.scope_user_id = e.scope_user_id
      WHERE b.organization_id = ${input.organizationId}::uuid
    ), hosts AS MATERIALIZED (
      SELECT h.* FROM local_inference_hosts h WHERE h.id IN (SELECT host_id FROM bindings)
        AND h.organization_id = ${input.organizationId}::uuid
    ), computers AS MATERIALIZED (
      SELECT c.* FROM executors c WHERE c.id IN (SELECT executor_id FROM hosts)
        AND c.organization_id = ${input.organizationId}::uuid
    ), teams AS MATERIALIZED (
      SELECT t.* FROM teams t JOIN projects p ON p.id = t.project_id
      WHERE p.organization_id = ${input.organizationId}::uuid AND (t.id IN (SELECT team_id FROM effective)
        OR t.id::text IN (SELECT pairing_team_id FROM computers)
        OR t.external_team_id IN (SELECT pairing_team_id FROM computers))
    ), users AS MATERIALIZED (
      SELECT u.id, u.uoa_sub AS "uoaSub", u.token_version AS "tokenVersion",
        EXISTS (SELECT 1 FROM organization_members m WHERE m.user_id = u.id
          AND m.organization_id = ${input.organizationId}::uuid AND m.deactivated_at IS NULL) AS member
      FROM users u WHERE u.id IN (SELECT user_id FROM effective UNION SELECT pairing_owner_user_id FROM computers)
    ), source_scopes AS MATERIALIZED (
      SELECT DISTINCT e.user_id, e.team_id, u."uoaSub" AS subject, t.external_team_id,
        o.external_org_id FROM effective e JOIN users u ON u.id = e.user_id
        JOIN teams t ON t.id = e.team_id JOIN organizations o ON o.id = ${input.organizationId}::uuid
      WHERE u."uoaSub" IS NOT NULL AND o.external_org_id IS NOT NULL
        AND t.external_org_id = o.external_org_id AND t.external_team_id IS NOT NULL
    )
    SELECT
      (SELECT jsonb_agg(to_jsonb(g)) FROM grants g) AS grants,
      (SELECT jsonb_agg(to_jsonb(b)) FROM bindings b) AS bindings,
      (SELECT jsonb_agg(to_jsonb(h)) FROM hosts h) AS hosts,
      (SELECT jsonb_agg(to_jsonb(c)) FROM computers c) AS executors,
      (SELECT jsonb_agg(to_jsonb(s)) FROM executor_team_access s WHERE s.executor_id IN (SELECT id FROM computers)
        AND s.team_id = ${input.selectedTeamId ?? null}::uuid) AS shares,
      (SELECT jsonb_agg(to_jsonb(d)) FROM executor_personal_inference_delegations d
        WHERE d.id IN (SELECT personal_delegation_id FROM hosts)) AS delegations,
      (SELECT jsonb_agg(to_jsonb(r)) FROM local_inference_resources r
        WHERE r.id IN (SELECT inference_resource_id FROM hosts)) AS resources,
      (SELECT jsonb_agg(jsonb_build_object('id', r.id, 'count',
        (SELECT count(*)::integer FROM inference_resource_admissions a WHERE a.resource_id = r.id AND a.state <> 'released')))
        FROM local_inference_resources r WHERE r.id IN (SELECT inference_resource_id FROM hosts)) AS occupied,
      (SELECT jsonb_agg(to_jsonb(s)) FROM scoped_settings s WHERE s.organization_id = ${input.organizationId}::uuid
        AND s.key = ${LOCAL_INFERENCE_ENABLED_SETTING_KEY} AND (s.scope = 'organization'
          OR s.scope = 'team' AND s.team_id IN (SELECT team_id FROM effective)
          OR s.scope = 'user' AND s.user_id IN (SELECT user_id FROM effective))) AS settings,
      (SELECT jsonb_agg(to_jsonb(t)) FROM teams t) AS teams,
      (SELECT jsonb_agg(to_jsonb(u)) FROM users u) AS users,
      (SELECT jsonb_build_object('externalOrgId', o.external_org_id) FROM organizations o
        WHERE o.id = ${input.organizationId}::uuid) AS organization,
      (SELECT jsonb_agg(jsonb_build_object('teamId', m.team_id, 'userId', m.user_id))
        FROM team_members m WHERE m.team_id IN (SELECT id FROM teams)
          AND m.user_id IN (SELECT id FROM users)) AS "teamMembers",
      (SELECT jsonb_agg(jsonb_build_object('userId', s.user_id, 'teamId', s.team_id, 'identities',
        COALESCE((SELECT jsonb_agg(jsonb_build_object('subject', c.subject, 'organizationId', c.organization_id,
          'teamId', c.team_id, 'tokenVersion', c.token_version, 'assuranceCredentialId', c.id)) FROM (
          SELECT c.* FROM uoa_assurance_credentials c
          JOIN uoa_session_credentials f ON f.family_id = c.family_id AND f.user_id = s.user_id
          JOIN refresh_tokens r ON r.id = f.last_local_token_id AND r.user_id = s.user_id
          WHERE f.refresh_token_expires_at > now() AND r.revoked_at IS NULL AND r.expires_at > now()
            AND NOT EXISTS (SELECT 1 FROM auth_sessions a WHERE a.id = r.session_id AND a.revoked_at IS NOT NULL)
            AND c.subject = s.subject AND c.organization_id = s.external_org_id AND c.team_id = s.external_team_id
            AND c.revoked_at IS NULL AND c.expires_at > now()
          ORDER BY (c.id = f.assurance_credential_id) DESC, c.created_at DESC LIMIT 3
        ) c), '[]'::jsonb))) FROM source_scopes s) AS "signIns"
  `)
  const raw = rows[0]!
  const table = <Row>(model: string, key: string): Row[] => ((raw[key] ?? []) as unknown[])
    .map(value => decodePrismaJsonRow<Row>(model, value)!)
  return {
    grants: table('ModelSubscriptionAgentGrant', 'grants'), bindings: table('AgentLocalInferenceBinding', 'bindings'),
    hosts: table('LocalInferenceHost', 'hosts'), executors: table('Executor', 'executors'),
    shares: table('ExecutorTeamAccess', 'shares'), delegations: table('ExecutorPersonalInferenceDelegation', 'delegations'),
    resources: table('LocalInferenceResource', 'resources'), settings: table('ScopedSetting', 'settings'),
    teams: table('Team', 'teams'), users: (raw.users ?? []) as UserSource[],
    organization: raw.organization as AvailabilityPageFacts['organization'],
    teamMembers: (raw.teamMembers ?? []) as AvailabilityPageFacts['teamMembers'],
    occupied: (raw.occupied ?? []) as AvailabilityPageFacts['occupied'],
    signIns: (raw.signIns ?? []) as AvailabilityPageFacts['signIns'],
  }
}
