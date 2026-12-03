import { Prisma, type PrismaClient } from '@prisma/client'
import { NO_SELECTED_TEAM_ID } from '@nessie/db'
import type { PaginationDirection } from '@nessie/schemas'

export type AuditLogFilters = {
  action?: string
  actorId?: string
  channelId?: string
  from?: Date
  organizationId: string
  outcome?: string
  projectId?: string
  resourceId?: string
  resourceType?: string
  selectedTeamId: string
  teamId?: string
  to?: Date
}

export type AuditLogBoundary = { id: string; createdAt: Date }
export type AuditLogRow = Omit<Awaited<ReturnType<PrismaClient['auditLog']['findFirstOrThrow']>>,
  'entryHash' | 'prevHash'>
export const isAuditUuid = (value: string): boolean => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value)

// Keep this predicate aligned with @nessie/team-admin's teamTriggerWhere. The
// audit resource reference is a string and has no foreign key to the trigger.
const teamTrigger = Prisma.sql`(t.agent_id IS NULL
  OR COALESCE(t.config -> 'createdByUserId', 'null'::jsonb) = 'null'::jsonb
  OR (t.type::text = 'webhook' AND COALESCE(t.config -> 'sentry', 'null'::jsonb) <> 'null'::jsonb))`

const currentTrigger = Prisma.sql`
  SELECT 1 FROM agent_triggers t
  LEFT JOIN agents ag ON ag.id = t.agent_id
  LEFT JOIN workflow_installations wi ON wi.id = t.workflow_installation_id
  WHERE t.id = CASE WHEN a.resource_id ~ '^[[:xdigit:]]{8}(-[[:xdigit:]]{4}){3}-[[:xdigit:]]{12}$'
    THEN a.resource_id::uuid END
    AND (ag.organization_id = a.organization_id OR wi.organization_id = a.organization_id)
`

const triggerHistory = Prisma.sql`SELECT 1 FROM audit_logs history
  WHERE history.organization_id = a.organization_id
    AND history.resource_type = 'agent_trigger' AND history.resource_id = a.resource_id`

const recordedTeam = Prisma.sql`(a.metadata ->> 'triggerAuditVisibility' = 'team'
  OR (a.action = 'trigger.created' AND a.metadata ->> 'visibility' = 'team'))`

/** A team reader sees team activity. Archived rows without evidence of their audience stay in the chain. */
const teamAuditRow = Prisma.sql`(
  a.resource_type <> 'agent_trigger' OR (
    COALESCE(a.metadata ->> 'triggerAuditVisibility', '') <> 'private'
    AND COALESCE(a.metadata ->> 'visibility', '') <> 'private'
    AND NOT EXISTS (${currentTrigger} AND NOT ${teamTrigger})
    AND (
      ${recordedTeam}
      OR ((EXISTS (${currentTrigger} AND ${teamTrigger}) OR EXISTS (${triggerHistory}
          AND (history.metadata ->> 'triggerAuditVisibility' = 'team'
            OR (history.action = 'trigger.created' AND history.metadata ->> 'visibility' = 'team'))))
        AND NOT EXISTS (${triggerHistory} AND (history.metadata ->> 'triggerAuditVisibility' = 'private'
            OR history.metadata ->> 'visibility' = 'private')
      ))
    )
  )
)`

/** One predicate for detail, pages, counts, summary and downloads. Chain verification reads the raw records. */
export const auditLogProjectionWhere = (filters: AuditLogFilters): Prisma.Sql => {
  const clauses = [
    Prisma.sql`a.organization_id = ${filters.organizationId}::uuid`,
    Prisma.sql`(a.team_id = ${filters.selectedTeamId || NO_SELECTED_TEAM_ID}::uuid
      OR (a.team_id IS NULL AND a.project_id IS NULL AND a.channel_id IS NULL))`,
    teamAuditRow,
  ]
  if (filters.action) clauses.push(Prisma.sql`a.action = ${filters.action}`)
  if (filters.actorId) clauses.push(Prisma.sql`a.actor_id = ${filters.actorId}`)
  if (filters.channelId) clauses.push(isAuditUuid(filters.channelId)
    ? Prisma.sql`a.channel_id = ${filters.channelId}::uuid` : Prisma.sql`FALSE`)
  if (filters.projectId) clauses.push(isAuditUuid(filters.projectId)
    ? Prisma.sql`a.project_id = ${filters.projectId}::uuid` : Prisma.sql`FALSE`)
  if (filters.teamId) clauses.push(isAuditUuid(filters.teamId)
    ? Prisma.sql`a.team_id = ${filters.teamId}::uuid` : Prisma.sql`FALSE`)
  if (filters.outcome) clauses.push(Prisma.sql`a.outcome::text = ${filters.outcome}`)
  if (filters.resourceType) clauses.push(Prisma.sql`a.resource_type = ${filters.resourceType}`)
  if (filters.resourceId) clauses.push(Prisma.sql`a.resource_id = ${filters.resourceId}`)
  if (filters.from) clauses.push(Prisma.sql`a.created_at >= ${filters.from}`)
  if (filters.to) clauses.push(Prisma.sql`a.created_at <= ${filters.to}`)
  return Prisma.join(clauses, ' AND ')
}

const auditLogColumns = Prisma.sql`a.id, a.action, a.outcome::text AS outcome, a.reason, a.metadata,
  a.organization_id AS "organizationId", a.project_id AS "projectId", a.team_id AS "teamId",
  a.channel_id AS "channelId", a.actor_type::text AS "actorType", a.actor_id AS "actorId",
  a.resource_type AS "resourceType", a.resource_id AS "resourceId", a.request_id AS "requestId",
  a.ip_address AS "ipAddress", a.user_agent AS "userAgent", a.created_at AS "createdAt"`

export const readAuditLogProjection = (
  prisma: Pick<PrismaClient, '$queryRaw'>,
  where: Prisma.Sql,
  limit: number,
  cursor: AuditLogBoundary | null = null,
  direction: PaginationDirection = 'forward',
): Promise<AuditLogRow[]> => {
  const backwards = direction === 'backward'
  const order = backwards ? Prisma.sql`a.created_at ASC, a.id ASC` : Prisma.sql`a.created_at DESC, a.id DESC`
  const boundary = !cursor ? Prisma.empty : backwards
    ? Prisma.sql`AND (a.created_at, a.id) > (${cursor.createdAt}, ${cursor.id}::uuid)`
    : Prisma.sql`AND (a.created_at, a.id) < (${cursor.createdAt}, ${cursor.id}::uuid)`
  return prisma.$queryRaw<AuditLogRow[]>`
    SELECT ${auditLogColumns} FROM audit_logs a WHERE ${where} ${boundary} ORDER BY ${order} LIMIT ${limit}
  `
}
