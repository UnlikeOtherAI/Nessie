import { Prisma, type PrismaClient } from '@prisma/client'
import {
  AuthorizedActionContextSchema, captureActorAuthorityReference, matchesActorAuthorityReference,
  parseProjectId, type AuthorizedActionContext,
} from '@nessie/schemas'
import { channelOwningTeamIdSql } from './team-scope.js'

type Db = Pick<PrismaClient, '$queryRaw' | '$executeRaw'>
const channelTeamId = channelOwningTeamIdSql(Prisma.sql`c`)

export class RunAuthorityOriginError extends Error {
  constructor(readonly code: 'RUN_EXECUTION_SCOPE_MISMATCH' | 'RUN_ORIGINAL_AUTHORITY_MISSING'
    | 'RUN_ORIGINAL_AUTHORITY_REQUIRED' | 'RUN_ORIGINAL_AUTHORITY_MISMATCH') {
    super(code)
    this.name = 'RunAuthorityOriginError'
  }
}

const executionTeamId = (actor: AuthorizedActionContext): string | null => {
  if (actor.tenant.teamId && actor.actionContext.teamId
    && actor.tenant.teamId !== actor.actionContext.teamId) throw new RunAuthorityOriginError('RUN_EXECUTION_SCOPE_MISMATCH')
  return actor.tenant.teamId ?? actor.actionContext.teamId ?? null
}

/** First enqueue captures new runs once. Legacy null is never inferred or backfilled. */
export const captureRunAuthorityOrigin = async (
  prisma: Db, runId: string, actor: AuthorizedActionContext,
  execution?: { agentId: string; threadId: string },
): Promise<AuthorizedActionContext> => {
  const teamId = executionTeamId(actor)
  const encoded = JSON.stringify(captureActorAuthorityReference(actor))
  await prisma.$executeRaw(Prisma.sql`UPDATE runs
    SET authorization_origin = ${encoded}::jsonb, authority_capture_pending = false
    WHERE id = ${runId}::uuid AND authority_capture_pending = true
      AND EXISTS (SELECT 1 FROM threads t JOIN channels c ON c.id = t.channel_id
        WHERE t.id = runs.thread_id AND c.organization_id = ${actor.tenant.organizationId}::uuid
          AND (${channelTeamId}) IS NOT DISTINCT FROM ${teamId}::uuid)
      AND (${execution?.agentId ?? null}::uuid IS NULL OR agent_id = ${execution?.agentId ?? null}::uuid)
      AND (${execution?.threadId ?? null}::uuid IS NULL OR thread_id = ${execution?.threadId ?? null}::uuid)`)
  return validateRunExecutionOrigin(prisma, runId, actor, execution)
}

/** Readmission validates retained proof only; it never captures or repairs historical authority. */
export const validateRunExecutionOrigin = async (
  prisma: Pick<PrismaClient, '$queryRaw'>, runId: string, actor: AuthorizedActionContext,
  execution?: { agentId: string; threadId: string },
): Promise<AuthorizedActionContext> => {
  const teamId = executionTeamId(actor)
  const rows = await prisma.$queryRaw<Array<{ authorization_origin: Prisma.JsonValue | null;
    external_org_id: string | null; organization_id: string; project_id: string | null;
    team_id: string | null; agent_id: string; thread_id: string }>>(Prisma.sql`
    SELECT r.authorization_origin, o.external_org_id, c.organization_id, c.project_id,
      (${channelTeamId}) AS team_id, r.agent_id, r.thread_id FROM runs r
    JOIN threads t ON t.id = r.thread_id JOIN channels c ON c.id = t.channel_id
    JOIN organizations o ON o.id = c.organization_id WHERE r.id = ${runId}::uuid`)
  const row = rows[0]
  if (!row || rows.length !== 1 || row.organization_id !== actor.tenant.organizationId) {
    throw new RunAuthorityOriginError('RUN_ORIGINAL_AUTHORITY_MISSING')
  }
  if (row.team_id !== teamId || (execution && (row.agent_id !== execution.agentId
    || row.thread_id !== execution.threadId))) throw new RunAuthorityOriginError('RUN_EXECUTION_SCOPE_MISMATCH')
  if (row.authorization_origin === null) {
    if (row.external_org_id) throw new RunAuthorityOriginError('RUN_ORIGINAL_AUTHORITY_REQUIRED')
  } else if (!matchesActorAuthorityReference(row.authorization_origin, actor)) {
    throw new RunAuthorityOriginError('RUN_ORIGINAL_AUTHORITY_MISMATCH')
  }
  // The conversation owns execution/billing scope. A session's project and an
  // agent's home project are unrelated routing context, never financial origin.
  // Spread the actor so its original authority and in-memory receipt survive.
  const tenant = { ...actor.tenant }
  if (row.project_id === null) delete tenant.projectId
  else tenant.projectId = parseProjectId(row.project_id)
  return { ...actor, tenant }
}

/** The original survives queue retention and contains only stable references. */
export const readRunAuthorityOrigin = async (
  prisma: Pick<PrismaClient, '$queryRaw'>, input: { runId: string; organizationId: string },
): Promise<AuthorizedActionContext | null> => {
  const rows = await prisma.$queryRaw<Array<{ authorization_origin: Prisma.JsonValue | null }>>(Prisma.sql`
    SELECT r.authorization_origin FROM runs r
    JOIN threads t ON t.id = r.thread_id JOIN channels c ON c.id = t.channel_id
    WHERE r.id = ${input.runId}::uuid AND c.organization_id = ${input.organizationId}::uuid`)
  const parsed = AuthorizedActionContextSchema.safeParse(rows[0]?.authorization_origin)
  return rows.length === 1 && parsed.success ? parsed.data : null
}
