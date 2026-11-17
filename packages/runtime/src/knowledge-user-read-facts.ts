import { Prisma, type PrismaClient } from '@prisma/client'
import { agentInTeamWhere, agentReadSqlWhere, buildVisibleAgentWhere, channelInTeamWhere,
  mailboxReadableWhere, projectInTeamWhere, teamContentProjectWhere, type VisibleAgentWhereInput } from '@nessie/db'
import type { LiveEntitlements } from './uoa-live-entitlements.js'
import { liveEntitlementsMatchReader } from './disclosure-viewer.js'
import type { BasisScopeRow } from './disclosure-predicate.js'
import type { MailboxDisclosureAudience } from './mailbox-disclosure-scopes.js'

export type KnowledgeUserReadFacts = {
  scope: VisibleAgentWhereInput
  localRole: string | null
  localActive?: boolean
  teamExists?: boolean
  channelIds: string[]; teamIds: string[]; visibleAgentIds: string[]
  projectIds: string[]; disclosureProjectIds: string[]; teamAgentIds: string[]
  teamProjects: Array<{ id: string; archivedAt: string | null }>
  requiredProjects?: Array<{ id: string; visibility: 'public' | 'protected'; members: Array<{ id: string }> }>
  mailAudiences?: MailboxDisclosureAudience[]
  materialScopes?: readonly BasisScopeRow[]
}

/** One request-local snapshot, using the same predicates as both existing viewers. */
export const readKnowledgeUserFacts = async (prisma: PrismaClient,
  scope: VisibleAgentWhereInput, live: LiveEntitlements,
  material?: { agentIds: readonly string[]; projectIds: readonly string[]; channelIds: readonly string[];
    scopes?: readonly BasisScopeRow[] },
): Promise<KnowledgeUserReadFacts | null> => {
  if (!scope.teamId || !liveEntitlementsMatchReader(live, scope.organizationId, scope.userId, scope.teamId)) return null
  const selectedProjects = agentReadSqlWhere('Project', 'p', teamContentProjectWhere(scope.teamId))
  const disclosureProjects = agentReadSqlWhere('Project', 'p', projectInTeamWhere(scope.teamId))
  const selectedAgents = agentReadSqlWhere('Agent', 'a', agentInTeamWhere(scope.teamId))
  const visibleAgents = agentReadSqlWhere('Agent', 'a', buildVisibleAgentWhere(scope))
  const channels = agentReadSqlWhere('Channel', 'c', channelInTeamWhere(scope.teamId))
  const agentsNeeded = material ? Prisma.sql`AND a.id = ANY(${[...material.agentIds]}::uuid[])` : Prisma.empty
  const projectsNeeded = material ? Prisma.sql`AND p.id = ANY(${[...material.projectIds]}::uuid[])` : Prisma.empty
  const channelsNeeded = material ? Prisma.sql`AND c.id = ANY(${[...material.channelIds]}::uuid[])` : Prisma.empty
  const audience = (admin: boolean) => agentReadSqlWhere('AgentMailbox', 'mb', mailboxReadableWhere({
    ...scope, teamId: scope.teamId!, isOrganizationAdmin: admin,
  }))
  const isAdmin = live.kind === 'uoa' ? Prisma.sql`${['owner', 'admin'].includes(live.organizationRole)}`
    : Prisma.sql`COALESCE((SELECT role IN ('owner', 'admin') FROM reader_membership), false)`
  const ids = (type: string) => material?.scopes?.filter(row => row.scopeType === type).map(row => row.scopeId) ?? []
  const rows = await prisma.$queryRaw<Array<Omit<KnowledgeUserReadFacts, 'scope'>>>(Prisma.sql`
    WITH reader_membership AS MATERIALIZED (SELECT m.role FROM organization_members m
      WHERE m.organization_id = ${scope.organizationId}::uuid AND m.user_id = ${scope.userId}::uuid
        AND m.deactivated_at IS NULL LIMIT 1), project_membership AS MATERIALIZED (
      SELECT p.id, p.deleted_at, ${disclosureProjects} AS selected
      FROM project_members pm JOIN projects p ON p.id = pm.project_id
      WHERE pm.user_id = ${scope.userId}::uuid AND p.organization_id = ${scope.organizationId}::uuid ${projectsNeeded}
    ) SELECT
      (SELECT m.role FROM reader_membership m) AS "localRole",
      EXISTS(SELECT 1 FROM reader_membership) AS "localActive",
      EXISTS(SELECT 1 FROM teams t JOIN projects p ON p.id = t.project_id
        WHERE t.id = ${scope.teamId}::uuid AND p.organization_id = ${scope.organizationId}::uuid) AS "teamExists",
      ARRAY(SELECT cm.channel_id::text FROM channel_members cm JOIN channels c ON c.id = cm.channel_id
        WHERE cm.user_id = ${scope.userId}::uuid AND c.organization_id = ${scope.organizationId}::uuid
          AND c.deleted_at IS NULL AND ${channels} ${channelsNeeded}) AS "channelIds",
      ARRAY(SELECT tm.team_id::text FROM team_members tm JOIN teams t ON t.id = tm.team_id
        JOIN projects p ON p.id = t.project_id WHERE tm.user_id = ${scope.userId}::uuid
          AND tm.team_id = ${scope.teamId}::uuid AND p.organization_id = ${scope.organizationId}::uuid) AS "teamIds",
      ARRAY(SELECT a.id::text FROM agents a WHERE ${visibleAgents} ${agentsNeeded}) AS "visibleAgentIds",
      ARRAY(SELECT p.id::text FROM project_membership p) AS "projectIds",
      ARRAY(SELECT p.id::text FROM project_membership p WHERE p.deleted_at IS NULL AND p.selected)
        AS "disclosureProjectIds",
      ARRAY(SELECT a.id::text FROM agents a WHERE a.organization_id = ${scope.organizationId}::uuid
        AND ${selectedAgents} ${agentsNeeded}) AS "teamAgentIds",
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id', mc.id, 'agentMailbox', jsonb_build_object('id', mb.id,
        'conversations', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', ec.id)) FROM email_conversations ec
          WHERE ec.mailbox_id = mb.id AND ec.id = ANY(${ids('email_conversation')}::uuid[])), '[]'::jsonb))))
        FROM channels mc JOIN agent_mailboxes mb ON mb.channel_id = mc.id
        WHERE mc.organization_id = ${scope.organizationId}::uuid
          AND (mb.id = ANY(${ids('email')}::uuid[]) OR mc.id = ANY(${ids('channel')}::uuid[])
            OR EXISTS(SELECT 1 FROM email_conversations ec WHERE ec.mailbox_id = mb.id
              AND ec.id = ANY(${ids('email_conversation')}::uuid[])))
          AND (CASE WHEN ${isAdmin} THEN ${audience(true)} ELSE ${audience(false)} END)), '[]'::jsonb)
        AS "mailAudiences",
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'visibility', p.visibility,
        'members', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', pm.id)) FROM project_members pm
          WHERE pm.project_id = p.id AND pm.user_id = ${scope.userId}::uuid), '[]'::jsonb)))
        FROM projects p WHERE p.organization_id = ${scope.organizationId}::uuid AND p.deleted_at IS NULL
          AND ${disclosureProjects} ${projectsNeeded}), '[]'::jsonb) AS "requiredProjects",
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'archivedAt', p.archived_at))
        FROM projects p WHERE p.organization_id = ${scope.organizationId}::uuid AND ${selectedProjects} ${projectsNeeded}),
        '[]'::jsonb) AS "teamProjects"
  `)
  const row = rows[0]!
  return { ...row, materialScopes: material?.scopes,
    ...(!material?.scopes ? { mailAudiences: undefined } : {}), scope, teamIds: live.kind === 'uoa'
    ? live.teamIds.filter(id => id === scope.teamId) : row.teamIds }
}

export const knowledgeFactsMatchReader = (facts: KnowledgeUserReadFacts | undefined,
  organizationId: string, userId: string, teamId: string | null, uoa: boolean): facts is KnowledgeUserReadFacts =>
  facts !== undefined && facts.scope.organizationId === organizationId && facts.scope.userId === userId
    && facts.scope.teamId === teamId && Boolean(facts.scope.uoaMembershipVerified) === uoa
