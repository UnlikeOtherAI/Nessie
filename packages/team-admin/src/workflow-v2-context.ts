import type { Prisma } from '@prisma/client'
import { detectSecrets, type AuthorizedActionContext } from '@nessie/schemas'
import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { findAccessibleTask } from './task-access.js'
import { isWorkflowAdmin } from './workflow-access.js'
import { resolveTaskHomeBoard } from './board-placement.js'

export function workflowViewer(actor: AuthorizedActionContext) {
  const teamId = selectedTeamIdOf(actor.tenant)
  if (!isSelectedTeam(teamId) || actor.actor.actorType !== 'user') throw new Error('WORKFLOW_PERSON_REQUIRED')
  return { teamId, userId: actor.actor.actorId, organizationId: actor.tenant.organizationId,
    isOrganizationAdmin: isWorkflowAdmin(actor) }
}

/**
 * Who may read a team's workflow definitions — their names, graphs and
 * revisions — within the selected team: an organisation admin. A member reads
 * only `memberWorkflowRead`'s run-facing commands.
 */
export const readsWorkflowDefinitions = (viewer: { isOrganizationAdmin: boolean }): boolean =>
  viewer.isOrganizationAdmin

export const sanitizeWorkflowData = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sanitizeWorkflowData)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .map(([key, item]) => [key, /password|authorization|api[_-]?key|token|secret/i.test(key)
      ? '[redacted]' : sanitizeWorkflowData(item)]))
  if (typeof value !== 'string') return value
  let clean = value
  for (const secret of detectSecrets(value).reverse())
    clean = clean.slice(0, secret.start) + '[redacted]' + clean.slice(secret.end)
  return clean.replace(/\bsecret_[\w-]+|\bBearer\s+[^\s,]+|\b(?:password|api[_-]?key|token|secret)\s*[:=]\s*[^\s,]+/gi, '[redacted]')
}

export const fenceWorkflowData = (value: unknown, kind: 'ticket' | 'trigger' = 'ticket') =>
  '<untrusted_' + kind + '_data>' + JSON.stringify(sanitizeWorkflowData(value)).replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e') + '</untrusted_' + kind + '_data>'

export type WorkflowSourceSink = (projectId: string) => void

export async function readWorkflowTicket(db: Prisma.TransactionClient, actor: AuthorizedActionContext,
  ticketId: string, consume: WorkflowSourceSink, workUnitId?: string) {
  const viewer = workflowViewer(actor)
  const task = await findAccessibleTask(db, viewer, ticketId)
  if (!task?.projectId) throw new Error('TICKET_UNAVAILABLE')
  consume(task.projectId)
  const home = await resolveTaskHomeBoard(db, task)
  const data = await db.task.findFirstOrThrow({
    where: { id: ticketId, organizationId: viewer.organizationId, projectId: task.projectId, archivedAt: null },
    select: {
      id: true, priority: true, title: true, detail: true, typeId: true, parentTaskId: true, updatedAt: true,
      documentLinks: { select: { pageId: true } },
      comments: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true, body: true } },
      labels: { select: { labelId: true } }, placements: { select: { columnId: true, boardId: true } },
      checklist: { select: { title: true, steps: { select: { key: true, title: true, result: true } } } },
      evals: { select: { id: true, title: true, description: true, checkedAt: true } },
    },
  })
  const board = home && await db.board.findFirstOrThrow({ where: { id: home.id, archivedAt: null },
    select: { id: true, name: true, columns: { where: { sourceStateRetired: false }, orderBy: { position: 'asc' }, select: { id: true, name: true } } } })
  const attachments = await db.attachment.findMany({
    where: { taskId: ticketId, removedAt: null }, select: { id: true, filename: true },
  })
  const units = await db.workUnit.findMany({
    where: { run: { taskId: ticketId,
      revision: { definition: { teamId: viewer.teamId, organizationId: viewer.organizationId } } } },
    select: { id: true, repository: true, branch: true, generation: true, pullRequest: true, evidence: true,
      writers: { orderBy: { createdAt: 'desc' }, select: { id: true, sessionId: true, prNumber: true, prHead: true, releasedAt: true } } },
  })
  const unit = units.find(u => u.id === workUnitId)
  if (workUnitId && !unit) throw new Error('WORK_UNIT_UNAVAILABLE')
  const active = unit?.writers.find(w => !w.releasedAt)
  const epic = data.parentTaskId && await findAccessibleTask(db, viewer, data.parentTaskId)
  const plan = await db.workflowPlan.findFirst({ where: { taskId: ticketId, teamId: viewer.teamId } })
  const dependencies = (plan?.plan as { dependencies?: unknown } | undefined)?.dependencies ?? []
  const ticket = {
    id: data.id, priority: data.priority, title: fenceWorkflowData(data.title), detail: fenceWorkflowData(data.detail),
    comments: fenceWorkflowData(data.comments), board, columns: board?.columns ?? [],
    column: data.placements.find(p => p.boardId === board?.id)?.columnId ?? null,
    type: data.typeId, epic: epic ? data.parentTaskId : null, labels: data.labels.map(l => l.labelId),
    checklist: fenceWorkflowData(data.checklist), evals: fenceWorkflowData(data.evals),
    // The ticket grants access to the relationship, never to a private page's contents.
    documents: fenceWorkflowData(data.documentLinks),
    attachments: fenceWorkflowData(attachments), dependencies,
    workUnits: units.map(u => ({ id: u.id, repository: u.repository, branch: u.branch, generation: u.generation })),
    sessions: units.flatMap(u => u.writers.map(w => w.sessionId).filter(Boolean)),
    pullRequests: units.flatMap(u => u.writers.filter(w => w.prNumber)
      .map(w => ({ number: w.prNumber, headSha: w.prHead }))),
    revision: data.updatedAt.toISOString(), observedAt: new Date().toISOString(),
  }
  const evidence = (Array.isArray(unit?.evidence) ? unit.evidence : []) as Array<Record<string, unknown>>
  const staging = evidence.find(e => e?.environment === 'staging' && typeof e.versionSha === 'string' &&
    e.repo === unit?.repository && e.generation === unit?.generation && e.workUnit === unit?.id
      && e.headSha === active?.prHead)
  const current = { staging: staging ? { versionSha: staging.versionSha } : null,
    workUnit: unit?.id, session: active?.sessionId, repository: unit?.repository,
    branch: unit?.branch, pullRequest: active?.prNumber, headSha: active?.prHead }
  return { ticket, current }
}
