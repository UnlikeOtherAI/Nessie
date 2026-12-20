import { ClientTaskClosedError, enqueueClientTaskReminder } from './client-task-reminders.js'
import type { Prisma, PrismaClient, TaskPriority } from '@prisma/client'
import { claimTaskEmbeddingInTransaction } from '@nessie/db'
import { recordPriorityChange } from './task-triage.js'
import type { AuthorizedActionContext, TaskEmbedOrigin, TaskEventOrigin } from '@nessie/schemas'

import { projectTaskInclude, type ProjectTaskRecord } from './project-task-records.js'
import { linkUploadsToTask, mapProjectTaskWithCount, recordAttachmentsAdded } from './task-attachments.js'
import { applyTaskLabelPlan, planTaskLabels, type TaskLabelSetError } from './task-labels.js'
import {
  catchTaskTypeOffBoard,
  lockTaskForTypeChange,
  refuseTaskTypeOffBoard,
  type TaskTypeSetError,
} from './task-types.js'
import {
  catchTaskHierarchyRefusal,
  lockAndCheckTaskHierarchy,
  lockTaskHierarchyRows,
  planTaskHierarchy,
  type ParentReadable,
  recordParentChanged,
  touchesTaskHierarchy,
  type TaskHierarchyError,
} from './task-hierarchy.js'
import { isUuid, SYSTEM_TASK_EVENT_ORIGIN, taskEventBy } from './task-access.js'
import { ticketRecipientsForActor } from './project-task-assignment.js'
import type { UoaRosterDeps } from './uoa-org-roster.js'
import { recordTaskEvent, taskDetailSha256 } from './task-event-dispatch.js'
import {
  type BoardSourceWriteBack,
  type BoardSourceWriteBackError,
} from './board-source-writeback.js'
import {
  applyFieldValuesPatch,
  listTaskFieldDefinitions,
  validateFieldValuesPatch,
  type TaskFieldError,
} from './task-fields.js'

export type ProjectTaskUpdateFields = {
  title?: string
  purpose?: string | null
  detail?: string | null
  priority?: TaskPriority
  dueDate?: Date | null
  remindAt?: Date | null
  reason?: string
  archivedAt?: Date | null
  storyPoints?: number | null
  /** A partial merge of custom field values; `null` clears one. */
  fieldValues?: Record<string, unknown>
  /** Replace-set of the ticket's labels (`setTaskLabels` semantics). */
  labelIds?: readonly string[]
  /**
   * A type of the ticket's home board, or `null` for "No type". Nessie's own
   * on a mirrored ticket too: it never goes upstream, and sync never writes it.
   */
  typeId?: string | null
  /**
   * An epic of the ticket's home board, or `null` to take it out of its epic.
   * Nessie's own on a mirrored ticket too, like its type.
   */
  parentTaskId?: string | null
  /** The actor's own unlinked uploads (description images) to link to the ticket. */
  attachmentIds?: readonly string[]
}

export const updateProjectTask = async (
  prisma: PrismaClient,
  input: {
    taskId: string
    /** Client next steps cannot be rescheduled after a concurrent close. */
    requireOpen?: boolean
    preserveReminderOffset?: boolean
    organizationId: string
    fields: ProjectTaskUpdateFields
    /**
     * `TaskEvent.by` for the history rows this write adds, and the uploader
     * whose files link. Absent or null for an agent with no person behind it,
     * which names itself with `agentId` and `unattended` and links no uploads.
     */
    actorId?: string | null
    /** Semantic projection claimed while the originating session still exists. */
    embedding?: { model: string; origin?: TaskEmbedOrigin }
    /** Set when an agent edits the ticket; see `TaskActor`. */
    agentId?: string | null
    unattended?: boolean
    /** The authenticated door, stamped by the caller's auth layer; absent ⇒ `system`. */
    origin?: TaskEventOrigin
    actorContext?: AuthorizedActionContext
    /** Live UOA roster dependencies used when validating `user` custom fields. */
    rosterDeps?: UoaRosterDeps
    /** The door's own read gate, asked of a newly named epic: one the caller cannot read is not found. */
    parentReadable?: ParentReadable
  },
  writeBack?: BoardSourceWriteBack,
  transaction?: Prisma.TransactionClient,
): Promise<
  | ProjectTaskRecord
  | { error: 'NOT_FOUND' }
  | TaskFieldError
  | TaskLabelSetError
  | TaskTypeSetError
  | TaskHierarchyError
  | BoardSourceWriteBackError
> => {
  const db = transaction ?? prisma
  const existing = await db.task.findFirst({
    where: { id: input.taskId, organizationId: input.organizationId },
    select: {
      id: true,
      organizationId: true,
      projectId: true,
      boardId: true,
      typeId: true,
      parentTaskId: true,
      iterationId: true,
      detail: true,
      priority: true,
      externalLink: { select: { sourceId: true } },
    },
  })
  if (!existing) return { error: 'NOT_FOUND' }
  const labelPlan = input.fields.labelIds === undefined
    ? null
    : await planTaskLabels(
        db,
        {
          id: existing.id,
          projectId: existing.projectId,
          boardId: existing.boardId ?? null,
          sourceId: existing.externalLink?.sourceId ?? null,
        },
        input.fields.labelIds,
      )
  if (labelPlan && 'error' in labelPlan) return labelPlan
  // Before any provider write, like the label plan: a refusal never follows a
  // write that already reached Jira. Checked again under the row lock below.
  const typeRefusal = await refuseTaskTypeOffBoard(db, existing, input.fields.typeId)
  if (typeRefusal) return typeRefusal
  // The epic and what a type change does to it (H2–H8), planned before any
  // provider write too, and decided again under the row and project locks.
  const hierarchyPatch = {
    ...(input.fields.typeId !== undefined ? { typeId: input.fields.typeId } : {}),
    ...(input.fields.parentTaskId !== undefined ? { parentTaskId: input.fields.parentTaskId } : {}),
  }
  const hierarchy = touchesTaskHierarchy(hierarchyPatch)
    ? await planTaskHierarchy(db, existing, hierarchyPatch, 'clear', { parentReadable: input.parentReadable })
    : null
  if (hierarchy && 'error' in hierarchy) return hierarchy

  // Custom field values are validated against the project's own definitions
  // before anything is written, so the JSONB column cannot accumulate a key no
  // definition explains.
  const patch = input.fields.fieldValues
  if (patch && Object.keys(patch).length > 0) {
    if (!existing.projectId) return { error: 'FIELD_UNKNOWN', fieldId: Object.keys(patch)[0] ?? '' }
    const definitions = await listTaskFieldDefinitions(prisma, existing.projectId)
    // Only the values of `user` fields are candidate member ids. Every string
    // in the patch is not: a `select` value is an option id and a `text` value
    // is prose, and asking Postgres to cast either to a uuid is an error.
    const userFieldIds = new Set(
      definitions.filter((field) => field.type === 'user').map((field) => field.id),
    )
    const userIds = Object.entries(patch)
      .filter(([fieldId, value]) => userFieldIds.has(fieldId) && typeof value === 'string')
      .map(([, value]) => value as string)
    // Validate UUIDs before touching Postgres or the live roster, and skip the
    // roster completely when only null/non-user fields are patched so clearing
    // stays independent of roster availability.
    const validUserIds = userIds.filter(isUuid)
    let activeMembers: ReadonlySet<string> = new Set()
    if (validUserIds.length > 0) {
      if (input.actorContext) {
        const recipients = await ticketRecipientsForActor(prisma, input.actorContext, existing.projectId,
          input.rosterDeps)
        activeMembers = new Set(recipients.keys())
      } else {
        activeMembers = new Set(
          (
            await db.organizationMember.findMany({
              where: {
                organizationId: input.organizationId,
                userId: { in: validUserIds },
                deactivatedAt: null,
              },
              select: { userId: true },
            })
          ).map((member) => member.userId),
        )
      }
    }
    const failure = validateFieldValuesPatch(definitions, patch, (userId) =>
      isUuid(userId) && activeMembers.has(userId),
    )
    if (failure) return failure
  }

  // Title, detail and deadline are source-owned on a mirrored task: the vendor
  // is asked *after* everything local has been validated — so a rejected custom
  // field cannot leave an upstream write already made — and its echo, not this
  // request, becomes the mirror.
  const fields = { ...input.fields }
  let labelsWrittenUpstream = false
  let appliedDetail = input.fields.detail
  if (!writeBack && existing.externalLink && (fields.title !== undefined || fields.detail !== undefined
    || fields.dueDate !== undefined || labelPlan?.upstreamLabelIds)) {
    return { error: 'SOURCE_UNAVAILABLE', detail: 'The provider connection is unavailable.' }
  }
  if (writeBack) {
    const change = {
      ...(labelPlan?.upstreamLabelIds ? { labelIds: labelPlan.upstreamLabelIds } : {}),
      ...(fields.title !== undefined ? { title: fields.title } : {}),
      ...(fields.detail !== undefined ? { description: fields.detail } : {}),
      ...(fields.dueDate !== undefined
        ? { dueDate: fields.dueDate?.toISOString().slice(0, 10) ?? null }
        : {}),
    }
    if (Object.keys(change).length > 0) {
      const outcome = await writeBack.apply({ taskId: input.taskId, change,
        actor: { actorId: input.actorId ?? null, actorContext: input.actorContext,
          agentId: input.agentId, unattended: input.unattended, origin: input.origin } })
      if (!outcome && existing.externalLink) {
        return { error: 'SOURCE_UNAVAILABLE', detail: 'This ticket is no longer linked to its source.' }
      }
      if (outcome && 'error' in outcome) return outcome
      // The echo already wrote those columns; writing them again from the
      // request would overwrite whatever the provider actually stored.
      if (outcome) {
        labelsWrittenUpstream = Boolean(labelPlan?.upstreamLabelIds)
        if (outcome.projection) appliedDetail = outcome.projection.detail
        delete fields.title
        delete fields.detail
        delete fields.dueDate
      }
    }
  }

  let effectiveReminderAt = fields.remindAt
  const data: Prisma.TaskUncheckedUpdateInput = {}
  if (fields.typeId !== undefined) data.typeId = fields.typeId
  if (fields.title !== undefined) data.title = fields.title
  if (fields.purpose !== undefined) data.purpose = fields.purpose
  if (fields.detail !== undefined) data.detail = fields.detail
  if (fields.priority !== undefined) data.priority = fields.priority
  if (fields.dueDate !== undefined) data.dueDate = fields.dueDate
  if (fields.remindAt !== undefined) {
    data.remindAt = fields.remindAt
    data.reminderGeneration = { increment: 1 }
  }
  if (fields.archivedAt !== undefined) data.archivedAt = fields.archivedAt
  if (fields.storyPoints !== undefined) data.storyPoints = fields.storyPoints

  const write = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
    transaction ? work(transaction) : prisma.$transaction(work)
  const task = await catchTaskHierarchyRefusal(() =>
    catchTaskTypeOffBoard(fields.typeId, () => write(async (tx) => {
    // The rows first, as every task write takes them — the ticket and an epic
    // it newly names, in id order. A move to another board holds the ticket's
    // row too, so the type is checked against the board the write lands on,
    // and `from` is what the ticket really had.
    if (input.requireOpen || fields.remindAt !== undefined || fields.dueDate !== undefined) {
      await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${existing.id}::uuid FOR UPDATE`
    }
    if (input.requireOpen) {
      const current = await tx.task.findUniqueOrThrow({ where: { id: existing.id }, select: { status: true } })
      if (['done', 'cancelled', 'failed'].includes(current.status)) throw new ClientTaskClosedError()
    }
    const previousTiming = fields.dueDate !== undefined || fields.remindAt !== undefined
      ? await tx.task.findUniqueOrThrow({ where: { id: existing.id },
          select: { dueDate: true, remindAt: true } }) : null
    if (input.preserveReminderOffset && fields.dueDate && previousTiming) {
      effectiveReminderAt = previousTiming.remindAt
        ? new Date(fields.dueDate.getTime() + previousTiming.remindAt.getTime()
          - (previousTiming.dueDate ?? previousTiming.remindAt).getTime()) : null
      data.remindAt = effectiveReminderAt
      data.reminderGeneration = { increment: 1 }
    }
    if (hierarchy) await lockTaskHierarchyRows(tx, hierarchy)
    const typeChange = fields.typeId !== undefined
      ? await lockTaskForTypeChange(tx, existing.id, fields.typeId)
      : null
    // Then the project row, and the hierarchy judged again under both.
    const settled = hierarchy ? await lockAndCheckTaskHierarchy(tx, hierarchy) : null
    const write: Prisma.TaskUncheckedUpdateInput = {
      ...data,
      ...(settled?.parentChange ? { parentPosition: null } : {}),
      ...(fields.parentTaskId !== undefined ? { parentTaskId: fields.parentTaskId } : {}),
      // A ticket becoming an epic leaves its sprint in the same write (H8).
      ...(settled?.clearIteration ? { iterationId: null } : {}),
    }
    if (Object.keys(write).length > 0) {
      await tx.task.update({ where: { id: existing.id }, data: write })
    }
    if (patch) await applyFieldValuesPatch(tx, existing.id, patch)
    const by = input.actorId || (input.unattended && input.agentId)
      ? taskEventBy({ ...input, userId: input.actorId ?? null })
      : null
    const origin = input.origin ?? SYSTEM_TASK_EVENT_ORIGIN
    const scope = { organizationId: existing.organizationId, projectId: existing.projectId }
    if (labelPlan) {
      await applyTaskLabelPlan(tx, labelPlan, { by, origin, ownedWrittenUpstream: labelsWrittenUpstream })
    }
    // History only: no ticket trigger acts on a type (TICKET_TRIGGER_EVENT_TYPES).
    if (typeChange && fields.typeId !== undefined && typeChange.previousTypeId !== fields.typeId) {
      await recordTaskEvent(tx, {
        taskId: existing.id,
        eventType: 'type_changed',
        payload: { ...(by ? { by } : {}), origin, from: typeChange.previousTypeId, to: fields.typeId },
        scope,
      })
    }
    if (settled?.parentChange) {
      await recordParentChanged(tx, { taskId: existing.id, scope, authorship: { by, origin }, ...settled.parentChange })
    }
    // The description gets a history line at all; the text itself is not
    // copied — only its hashes, so a wake can tell whether what the ticket says
    // now is still what this author wrote (`detailSha256`), and whether the
    // text its agent last saw is the one this edit changed
    // (`previousDetailSha256`), which is when a diff is this author's alone.
    if (input.fields.detail !== undefined && appliedDetail !== existing.detail) {
      await recordTaskEvent(tx, {
        taskId: existing.id,
        eventType: 'detail_edited',
        payload: {
          by,
          origin,
          detailSha256: taskDetailSha256(appliedDetail ?? null),
          previousDetailSha256: taskDetailSha256(existing.detail),
        },
        scope,
      })
    }
    // A priority change wrote nothing before ticket triggers followed it. On a
    // queued ticket it re-sorts the machine queue it waits in, and wakes nothing.
    if (fields.priority !== undefined && fields.priority !== existing.priority) {
      await recordPriorityChange(tx, existing, fields.priority, by, origin)
    }
    if (input.actorId && input.fields.attachmentIds?.length) {
      const linked = await linkUploadsToTask(tx, {
        organizationId: input.organizationId,
        uploaderUserId: input.actorId,
        taskId: existing.id,
        attachmentIds: input.fields.attachmentIds,
      })
      await recordAttachmentsAdded(tx, {
        taskId: existing.id,
        by: input.actorId,
        attachmentIds: linked,
      })
    }
    if (previousTiming) await recordTaskEvent(tx, { taskId: existing.id, eventType: 'schedule_changed',
      payload: { ...(by ? { by } : {}), origin,
        from: { dueDate: previousTiming.dueDate?.toISOString() ?? null,
          remindAt: previousTiming.remindAt?.toISOString() ?? null },
        to: {
          dueDate: (fields.dueDate === undefined ? previousTiming.dueDate : fields.dueDate)?.toISOString() ?? null,
          remindAt: (effectiveReminderAt === undefined
            ? previousTiming.remindAt : effectiveReminderAt)?.toISOString() ?? null },
        ...(fields.reason ? { reason: fields.reason } : {}) }, scope })
    const updated = await tx.task.findFirstOrThrow({
      where: { id: existing.id },
      include: projectTaskInclude,
    })
    if (effectiveReminderAt !== undefined) await enqueueClientTaskReminder(tx, updated)
    if (input.embedding) {
      await claimTaskEmbeddingInTransaction(tx, {
        detail: updated.detail,
        embeddingModel: input.embedding.model,
        id: updated.id,
        organizationId: input.organizationId,
        ...(input.embedding.origin ? { origin: input.embedding.origin } : {}),
        purpose: updated.purpose,
        title: updated.title,
      })
    }
    return updated
  })))
  if ('error' in task) return task
  return mapProjectTaskWithCount(db, task)
}
