import { Prisma, type PrismaClient } from '@prisma/client'
import type { agentOwnerPrincipalSelect } from './agent-record.js'
import { agentListSqlWhere } from './agent-list-sql.js'

type Row = Prisma.AgentGetPayload<{ select: {
  id: true; name: true; role: true; status: true; ownerUserId: true
  ownerPrincipal: ReturnType<typeof agentOwnerPrincipalSelect>; agentKind: true; systemManaged: true
  systemSlug: true; visibility: true; provider: true; model: true; teamId: true
  localInferenceBindingId: true; avatarAttachmentId: true; avatarBackgroundColor: true; listSortName: true
} }>

/** Bounded ordered scan; relation predicates remain EXISTS rather than outer joins and sorts. */
export const agentListRowQueries = (
  where: Prisma.AgentWhereInput, organizationId: string, teamId: string, limit: number,
  backward: boolean, cursor: { sortName: string; id: string } | null,
) => {
  const predicate = agentListSqlWhere(where)
  const comparison = Prisma.raw(backward ? '<' : '>')
  const order = Prisma.raw(backward ? 'DESC' : 'ASC')
  const boundary = cursor ? Prisma.sql`(a.list_sort_name, a.id) ${comparison}
    (${cursor.sortName}, ${cursor.id}::uuid)` : Prisma.sql`TRUE`
  const columns = Prisma.sql`a.id, a.name, a.role, a.status, a.owner_user_id, a.agent_kind, a.system_managed,
    a.system_slug, a.visibility, a.provider, a.model, a.team_id, a.local_inference_binding_id,
    a.avatar_attachment_id, a.avatar_background_color, a.list_sort_name`
  return {
    count: Prisma.sql`SELECT count(*)::integer AS total FROM agents a WHERE ${predicate}`,
    page: Prisma.sql`
      SELECT a.id, a.name, a.role, a.status, a.owner_user_id AS "ownerUserId",
        a.agent_kind AS "agentKind", a.system_managed AS "systemManaged", a.system_slug AS "systemSlug",
        a.visibility, a.provider, a.model, a.team_id AS "teamId",
        a.local_inference_binding_id AS "localInferenceBindingId", a.avatar_attachment_id AS "avatarAttachmentId",
        a.avatar_background_color AS "avatarBackgroundColor", a.list_sort_name AS "listSortName",
        (SELECT jsonb_build_object('id', u.id, 'uoaSub', u.uoa_sub, 'displayName', u.display_name,
          'avatarAttachmentId', u.avatar_attachment_id, 'organizationMembers', COALESCE(
            (SELECT jsonb_agg(jsonb_build_object('deactivatedAt', m.deactivated_at)) FROM organization_members m
              WHERE m.user_id = u.id AND u.uoa_sub IS NULL AND m.organization_id = ${organizationId}::uuid), '[]'::jsonb))
          FROM users u WHERE u.id = a.owner_user_id) AS "ownerPrincipal"
      FROM (
        (SELECT ${columns} FROM agents a WHERE ${predicate} AND ${boundary}
          AND a.system_managed = false AND a.team_id = ${teamId}::uuid
          ORDER BY a.list_sort_name ${order}, a.id ${order} LIMIT ${limit + 1})
        UNION ALL
        (SELECT ${columns} FROM agents a WHERE ${predicate} AND ${boundary} AND a.system_managed = true
          ORDER BY a.list_sort_name ${order}, a.id ${order} LIMIT ${limit + 1})
      ) a
      ORDER BY a.list_sort_name ${order}, a.id ${order} LIMIT ${limit + 1}
    `,
  }
}

export const readAgentListRows = async (
  prisma: PrismaClient, where: Prisma.AgentWhereInput, organizationId: string, teamId: string, limit: number,
  backward: boolean, cursor: { sortName: string; id: string } | null,
): Promise<{ rows: Row[]; total: number }> => {
  const sql = agentListRowQueries(where, organizationId, teamId, limit, backward, cursor)
  const [counts, rows] = await Promise.all([
    prisma.$queryRaw<{ total: number }[]>(sql.count),
    prisma.$queryRaw<Row[]>(sql.page),
  ])
  return { rows, total: counts[0]?.total ?? 0 }
}
