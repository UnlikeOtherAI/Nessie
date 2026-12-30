import { Prisma } from '@prisma/client'
import { archiveAuthority } from '../run/dev-ticket-archive.js'
import { endedWriter, readWriter, WriterWithdrawn } from '../run/dev-ticket-writer.js'

// The earlier writer must be fully released. A failed launch without a
// physical thread or an unrelated work unit cannot replace it.
export const supersededWriter = Prisma.sql`
  d.released_at IS NOT NULL AND d.withdrawn_at IS NOT NULL AND d.work_unit_id IS NULL
  AND d.session_id IS NOT NULL AND d.last_run_id IS NOT NULL AND d.source = 't3'
  AND EXISTS (SELECT 1 FROM dev_ticket_writers later
    WHERE later.work_id = d.work_id AND later.task_id = d.task_id AND later.agent_id = d.agent_id
      AND later.team_id = d.team_id AND later.organization_id = d.organization_id AND later.project_id = d.project_id
      AND later.assignment_revision = d.assignment_revision AND later.generation = d.generation
      AND later.work_unit_id IS NULL AND later.created_at > d.created_at AND later.source = 't3'
      AND later.session_id IS NOT NULL AND later.last_run_id IS NOT NULL AND later.id <> d.id
      AND (later.session_id <> d.session_id OR later.machine_id <> d.machine_id))`

export async function supersededSession(db: Prisma.TransactionClient, id: string) {
  const [result] = await db.$queryRaw<{ superseded: boolean }[]>`
    SELECT (${supersededWriter}) AS superseded FROM dev_ticket_writers d WHERE d.id = ${id}::uuid`
  return result?.superseded === true
}

// A PR-carrying superseded writer may retire only when a later implementer on
// the exact same assignment and branch took over that PR via verifiedTransfer.
export const transferredPullWriter = Prisma.sql`
  d.pr_number IS NOT NULL AND EXISTS (SELECT 1 FROM dev_ticket_writers later
    WHERE later.work_id = d.work_id AND later.task_id = d.task_id AND later.agent_id = d.agent_id
      AND later.team_id = d.team_id AND later.organization_id = d.organization_id AND later.project_id = d.project_id
      AND later.assignment_revision = d.assignment_revision AND later.generation = d.generation
      AND later.branch = d.branch AND later.work_unit_id IS NULL AND later.created_at > d.created_at
      AND later.source = 't3' AND later.session_id IS NOT NULL AND later.last_run_id IS NOT NULL
      AND later.id <> d.id AND (later.session_id <> d.session_id OR later.machine_id <> d.machine_id)
      AND later.intent->'transfer'->>'from' = d.id::text
      AND later.intent->'transfer'->>'number' = d.pr_number::text)`

export async function transferredPull(db: Prisma.TransactionClient, id: string) {
  const [result] = await db.$queryRaw<{ transferred: boolean }[]>`
    SELECT (${transferredPullWriter}) AS transferred FROM dev_ticket_writers d WHERE d.id = ${id}::uuid`
  return result?.transferred === true
}

// An annotation belongs to two *assignments*, never just a ticket number. Both
// ends have the same team agent, authorizer, board rule and project audience.
// Use this predicate on write AND read. Never infer an edge from a branch or title.
export const eligible = Prisma.sql`
  FROM dev_ticket_writers d
  JOIN dev_thread_links l ON l.id = d.id AND l.thread_id = d.session_id AND l.agent_id = d.agent_id
    AND l.task_id = d.task_id AND l.team_id = d.team_id AND l.organization_id = d.organization_id
    AND l.project_id = d.project_id AND l.environment_id::text = d.intent->>'environmentId'
    AND l.remote_project_id = d.intent->>'t3ProjectId'
  JOIN agent_ticket_work w ON w.id = d.work_id AND w.task_id = d.task_id AND w.agent_id = d.agent_id
    AND w.organization_id = d.organization_id AND w.project_id = d.project_id
    AND w.status = 'active' AND w.ended_at IS NULL AND w.delivery_receipt->>'hold' IS NULL
  JOIN agents a ON a.id = w.agent_id AND a.visibility = 'team' AND a.deleted_at IS NULL
  JOIN agent_triggers g ON g.id = w.trigger_id AND g.agent_id = w.agent_id
    AND g.type = 'ticket_changed' AND g.enabled AND g.status = 'active'
  JOIN tasks src ON src.id = w.task_id AND src.project_id = w.project_id AND src.organization_id = w.organization_id
    AND src.archived_at IS NULL AND src.assignee_user_id IS NULL AND src.owner_user_id IS NULL
    AND (src.team_id IS NULL OR src.team_id = d.team_id)
    AND (src.assignee_agent_id IS NULL OR src.assignee_agent_id = w.agent_id)
    AND src.assignment_revision = d.assignment_revision AND src.start_generation = d.generation
    AND (w.start_generation IS NULL OR w.start_generation = d.generation)
  JOIN agent_ticket_work peer ON peer.agent_id = w.agent_id AND peer.trigger_id = w.trigger_id
    AND peer.started_by_user_id = w.started_by_user_id AND peer.project_id = w.project_id
    AND peer.organization_id = w.organization_id AND peer.task_id <> w.task_id
    AND peer.status = 'active' AND peer.ended_at IS NULL AND peer.delivery_receipt->>'hold' IS NULL
  JOIN tasks dst ON dst.id = peer.task_id AND dst.project_id = w.project_id AND dst.organization_id = w.organization_id
    AND dst.board_id IS NOT DISTINCT FROM src.board_id AND dst.archived_at IS NULL
    AND dst.assignee_user_id IS NULL AND dst.owner_user_id IS NULL AND (dst.team_id IS NULL OR dst.team_id = d.team_id)
    AND (dst.assignee_agent_id IS NULL OR dst.assignee_agent_id = peer.agent_id)
    AND (peer.start_generation IS NULL OR peer.start_generation = dst.start_generation)
  JOIN threads origin ON origin.id = w.thread_id
  JOIN threads target ON target.id = peer.thread_id AND target.channel_id = origin.channel_id`

export const referenceEdges = Prisma.sql`${eligible}
  JOIN dev_ticket_session_references ref ON ref.writer_id = d.id AND ref.work_id = peer.id
    AND ref.assignment_revision = dst.assignment_revision AND ref.generation = dst.start_generation`

// Use the inventory's current grant, assignment and repository checks also
// when computing a status hint. An old reference never keeps a grant alive.
export async function readableSession(db: Prisma.TransactionClient, id: string, workId: string,
  archivedUnsettled = false) {
  const writer = await readWriter(db, id)
  const link = await db.devThreadLink.findUnique({ where: { id } })
  if (!writer || !link || (link.fencedAt && !writer.releasedAt) || writer.workId !== workId
    || link.environmentId !== writer.intent.environmentId
    || link.remoteProjectId !== writer.intent.t3ProjectId || link.projectId !== writer.projectId
    || link.teamId !== writer.teamId || link.taskId !== writer.taskId) return false
  try {
    if (archivedUnsettled) await archiveAuthority(db, writer, link)
    else await endedWriter(db, writer, link)
    return true
  } catch (error) {
    if (error instanceof WriterWithdrawn) return false
    throw error
  }
}

/** The owner handles all questions. A dependent ticket needs a status check, never a second intervention. */
export async function sharedSessionBlocked(db: Prisma.TransactionClient, workId: string, teamId: string) {
  const blocked = await db.$queryRaw<{ id: string; owner: string }[]>`
    SELECT d.id, w.id AS owner ${referenceEdges}
    WHERE peer.id = ${workId}::uuid AND d.team_id = ${teamId}::uuid AND d.source = 't3'
      AND d.released_at IS NULL AND d.withdrawn_at IS NULL
      AND (d.pending_turn IS NOT NULL OR d.intent ? 'importWatch' OR l.state IN ('waiting','failed','closed')
        OR COALESCE(l.last_checked_at, l.started_at) < now() - interval '1 hour'
        OR l.updated_at < now() - interval '1 hour'
        OR EXISTS (SELECT 1 FROM dev_ticket_coordination c WHERE c.writer_id = d.id
          AND c.kind = 'question' AND c.status IN ('open','human','ready','sending')))`
  for (const row of blocked) {
    if (await readableSession(db, row.id, row.owner)) return true
  }
  return false
}
