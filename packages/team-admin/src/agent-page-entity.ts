import { Prisma, type PrismaClient } from '@prisma/client'
import { agentAccessibleToActorWhere, decodePrismaJsonRow, type LiveEntitlements } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { AgentEntitlementScope, agentEntitlementInclude } from './agent-list.js'
import { buildAgentEntitlementWhere } from './agent-list.js'
import { agentActivityChannelWhere } from './agent-activity.js'
import { agentReadSqlWhere } from './agent-list-sql.js'
import { buildVisibleAgentWhere, agentWorkingInTeamWhere } from '@nessie/db'
import { emailTriggerAgentWhere } from './mailbox-agent-access.js'
import { callerHomeDmWhere } from './agent-conversation-rooms.js'

export type AgentPageEntity = Prisma.AgentGetPayload<{ include: ReturnType<typeof agentEntitlementInclude> }>
  & { accessible: boolean; mailboxInTeam: boolean; userVisible: boolean; triggerAuthorVisible: boolean;
    homeConversationVisible: boolean }

/** One statement for the entitled row and every relation its record consumes.
 * The route and the single-resource readers keep their existing predicates:
 * reachability is deliberately separate from record entitlement for built-ins.
 */
export const readAgentPageEntity = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, agentId: string,
  scope: AgentEntitlementScope, live: LiveEntitlements,
): Promise<AgentPageEntity | null> => {
  const entitled = agentReadSqlWhere('Agent', 'a', { ...buildAgentEntitlementWhere(scope), id: agentId })
  const reach = agentAccessibleToActorWhere(actor, live)
  const accessible = reach ? agentReadSqlWhere('Agent', 'a', reach) : Prisma.sql`FALSE`
  const channels = agentReadSqlWhere('Channel', 'c', agentActivityChannelWhere(scope))
  const mailboxTeam = agentReadSqlWhere('Agent', 'a', agentWorkingInTeamWhere(scope.teamId))
  const userVisible = agentReadSqlWhere('Agent', 'a', buildVisibleAgentWhere({ organizationId: scope.organizationId,
    userId: scope.userId, teamId: scope.teamId, uoaMembershipVerified: live.kind === 'uoa' }))
  const triggerAuthorVisible = agentReadSqlWhere('Agent', 'a', emailTriggerAgentWhere({
    organizationId: scope.organizationId, userId: scope.userId, teamId: scope.teamId,
    uoaMembershipVerified: live.kind === 'uoa',
  }, agentId))
  const homeConversation = agentReadSqlWhere('Channel', 'home_channel', callerHomeDmWhere({
    agentId, organizationId: scope.organizationId, startedByUserId: scope.userId, teamId: scope.teamId,
  }))
  const rows = await prisma.$queryRaw<Array<{ agent: unknown; accessible: boolean;
    mailboxInTeam: boolean; userVisible: boolean; triggerAuthorVisible: boolean; homeConversationVisible: boolean;
    owner: AgentPageEntity['ownerPrincipal']; bindings: AgentPageEntity['bindings'] }>>(Prisma.sql`
    SELECT to_jsonb(a) || jsonb_build_object('default_run_credit_cap', a.default_run_credit_cap::text) AS agent, ${accessible} AS accessible,
      ${mailboxTeam} AS "mailboxInTeam", ${userVisible} AS "userVisible",
      ${triggerAuthorVisible} AS "triggerAuthorVisible",
      (a.system_managed AND a.deleted_at IS NULL AND EXISTS(SELECT 1 FROM channels home_channel
        WHERE ${homeConversation})) AS "homeConversationVisible",
      (SELECT jsonb_build_object('id', u.id, 'uoaSub', u.uoa_sub, 'displayName', u.display_name,
        'avatarAttachmentId', u.avatar_attachment_id, 'organizationMembers', COALESCE(
          (SELECT jsonb_agg(jsonb_build_object('deactivatedAt', m.deactivated_at))
            FROM organization_members m WHERE m.user_id = u.id AND u.uoa_sub IS NULL
              AND m.organization_id = ${scope.organizationId}::uuid), '[]'::jsonb))
        FROM users u WHERE u.id = a.owner_user_id) AS owner,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('channelId', b.channel_id) ORDER BY b.created_at)
        FROM agent_bindings b JOIN channels c ON c.id = b.channel_id
        WHERE b.agent_id = a.id AND ${channels}), '[]'::jsonb) AS bindings
    FROM agents a WHERE ${entitled} LIMIT 1
  `)
  const row = rows[0]
  if (!row) return null
  const agent = decodePrismaJsonRow<Omit<AgentPageEntity,
    'ownerPrincipal' | 'bindings' | 'accessible' | 'mailboxInTeam' | 'userVisible'
    | 'triggerAuthorVisible' | 'homeConversationVisible'>>('Agent', row.agent)!
  return { ...agent, ownerPrincipal: row.owner, bindings: row.bindings, accessible: row.accessible,
    mailboxInTeam: row.mailboxInTeam, userVisible: row.userVisible, triggerAuthorVisible: row.triggerAuthorVisible,
    homeConversationVisible: row.homeConversationVisible }
}
