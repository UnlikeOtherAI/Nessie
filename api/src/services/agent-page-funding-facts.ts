import { Prisma, type PrismaClient, type Agent, type ModelSubscriptionAgentGrant,
  type AgentLocalInferenceBinding, type ScopedSetting } from '@prisma/client'
import { decodePrismaJsonRow } from '@nessie/runtime'
import { MODEL_RESIDENCY_SETTING_KEY, MODEL_TIER_PLAN_SETTING_KEY, type AuthorizedActionContext } from '@nessie/schemas'
import { composeModelTierPlan, StoredModelTierPlanSchema, effectiveModelResidency,
  parseStoredModelResidency } from '@nessie/team-admin'

type FundingRow = { grant: unknown; bindings: unknown[]; teamExists: boolean; settings: unknown[]; plan: unknown }

export const agentPageFundingRead = (actor: AuthorizedActionContext,
  agent: Agent, teamId: string | null) => {
  const org = actor.tenant.organizationId
  const user = actor.actor.actorId
  const query = Prisma.sql`
    WITH current_grant AS MATERIALIZED (
      SELECT g.* FROM model_subscription_agent_grants g WHERE g.organization_id = ${org}::uuid
        AND g.agent_id = ${agent.id}::uuid AND g.scope_user_id = ${agent.systemManaged ? user : ''}
    ) SELECT (SELECT to_jsonb(g) FROM current_grant g) AS grant,
      COALESCE((SELECT jsonb_agg(to_jsonb(b)) FROM agent_local_inference_bindings b
        WHERE b.organization_id = ${org}::uuid AND b.agent_id = ${agent.id}::uuid
          AND (b.id = (SELECT g.local_inference_binding_id FROM current_grant g)
            AND b.scope_user_id = ${user}
            OR b.id = ${agent.localInferenceBindingId}::uuid AND b.scope_user_id = ''
              AND ${agent.ownerUserId === user})), '[]'::jsonb) AS bindings,
      (${teamId === null} OR EXISTS(SELECT 1 FROM teams t JOIN projects p ON p.id = t.project_id
        WHERE t.id = ${teamId}::uuid AND p.organization_id = ${org}::uuid)) AS "teamExists",
      COALESCE((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.updated_at DESC, s.id DESC) FROM scoped_settings s
        WHERE s.key = ${MODEL_RESIDENCY_SETTING_KEY} AND s.organization_id = ${org}::uuid AND s.user_id IS NULL
          AND (s.scope = 'organization' AND s.team_id IS NULL OR s.scope = 'team' AND s.team_id = ${teamId}::uuid)),
        '[]'::jsonb) AS settings,
      (SELECT s.value FROM installation_settings s WHERE s.key = ${MODEL_TIER_PLAN_SETTING_KEY}) AS plan
  `
  const project = (row: FundingRow) => {
    const settings = row.settings.map(raw => decodePrismaJsonRow<ScopedSetting>('ScopedSetting', raw)!)
    const residencyRow = (scope: string) => {
      const value = settings.find(setting => setting.scope === scope)
      return { locked: value?.locked ?? false, value: parseStoredModelResidency(value?.value) }
    }
    const plan = StoredModelTierPlanSchema.safeParse(row.plan)
    return { grant: decodePrismaJsonRow<ModelSubscriptionAgentGrant>('ModelSubscriptionAgentGrant', row.grant),
      bindings: row.bindings.map(raw => decodePrismaJsonRow<AgentLocalInferenceBinding>('AgentLocalInferenceBinding', raw)!),
      teamExists: row.teamExists, plan: composeModelTierPlan(plan.success ? plan.data : null),
      residency: effectiveModelResidency({ organisation: residencyRow('organization'),
        team: teamId ? residencyRow('team') : null }) }
  }
  return { query, project }
}

export const readAgentPageFundingFacts = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  agent: Agent, teamId: string | null) => {
  const read = agentPageFundingRead(actor, agent, teamId)
  return read.project((await prisma.$queryRaw<FundingRow[]>(read.query))[0]!)
}

export type AgentPageFundingFacts = Awaited<ReturnType<typeof readAgentPageFundingFacts>>
