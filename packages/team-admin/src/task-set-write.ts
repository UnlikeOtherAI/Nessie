import { isDeepStrictEqual } from 'node:util'
import { Prisma } from '@prisma/client'
import {
  personalAssistantHomeKey, TaskSetCreateSchema, TaskSetUpdateSchema, TaskSetProcessorSchema,
  TaskSetOutputSchema, TaskSetSourceSchema, type TaskSetSource, type TaskSetOutput,
  type AuthorizedActionContext, type TaskSetCreate, type TaskSetUpdate, type TaskSetDisclosure,
} from '@nessie/schemas'
import { mergeTaskSetDisclosure } from './task-set-disclosure.js'
import { selectedTeamIdOf } from '@nessie/db'
import { appendTaskSetItems, lockTaskSet } from './task-set-items.js'
import { resolveTaskSetProcessor, type TaskSetModelDeps } from './task-set-processors.js'
import {
  assertTaskSetActor, auditTaskSetMutation, getTaskSetForActor, taskSetJson, TaskSetError,
} from './task-set-access.js'
import { taskSetRecord } from './task-set-read.js'
import { authorizeTaskSetSource, authorizeTaskSetOutput } from './task-set-documents.js'


const validateOutputSource = (source: TaskSetSource | null | undefined, output: TaskSetOutput): void => {
  if (output.kind === 'spreadsheet' && output.appendToSource && (source?.format !== 'xlsx'
    || !source.selection.sheet || !source.selection.headerRow)) {
    throw new TaskSetError('TASK_SET_OUTPUT_SOURCE',
      'Choose an Excel file, worksheet and header row before keeping the original columns.')
  }
}

export const validateTaskSetReceiver = async (
  prisma: TaskSetModelDeps['prisma'], actor: AuthorizedActionContext, receiver: TaskSetCreate['receiver'],
): Promise<void> => {
  if (!receiver) return
  const { userId } = await assertTaskSetActor(prisma, actor)
  const binding = await prisma.agentBinding.findFirst({ where: {
    agentId: receiver.agentId, channelId: receiver.channelId,
    agent: { organizationId: actor.tenant.organizationId, deletedAt: null },
    channel: { organizationId: actor.tenant.organizationId, deletedAt: null, members: { some: { userId } } },
  }, select: { id: true } })
  if (!binding) throw new TaskSetError('TASK_SET_RECEIVER', 'Select an agent in a conversation you can access.', 403)
}

/**
 * The old handoff names the old receiver. Retiring it, rather than deleting it,
 * keeps what was sent on record and lets Retry delivery write a new one.
 */
const retireTaskSetHandoff = async (tx: Prisma.TransactionClient, taskSetId: string): Promise<void> => {
  await tx.agentMailboxMessage.updateMany({
    where: { taskSetId, status: { in: ['queued', 'processing'] } }, data: { status: 'dead_letter' },
  })
  await tx.agentMailboxMessage.updateMany({ where: { taskSetId }, data: { correlationId: null } })
}

export const createTaskSetForActor = async (
  deps: TaskSetModelDeps, actor: AuthorizedActionContext, raw: TaskSetCreate,
  disclosure?: TaskSetDisclosure,
) => {
  const input = TaskSetCreateSchema.parse(raw)
  validateOutputSource(input.source, input.output)
  const { userId } = await assertTaskSetActor(deps.prisma, actor)
  const processor = await resolveTaskSetProcessor(deps, actor, input.processor)
  const source = input.source ? await authorizeTaskSetSource(deps.prisma, actor, input.source) : null
  if (input.output.kind !== 'journal') await authorizeTaskSetOutput(deps.prisma, actor, input.output)
  await validateTaskSetReceiver(deps.prisma, actor, input.receiver)
  if (input.source && input.items?.length) throw new TaskSetError('TASK_SET_SOURCE', 'Choose a source or manual tasks.')
  const channel = await deps.prisma.channel.findFirst({ where: {
    organizationId: actor.tenant.organizationId, deletedAt: null,
    dmKey: personalAssistantHomeKey({
      organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant), userId,
    }),
    members: { some: { userId } },
  }, select: { id: true } })
  if (!channel) throw new TaskSetError('TASK_SET_SETUP', 'Open your personal assistant once to finish setup.')
  if (input.originThreadId) {
    const origin = await deps.prisma.thread.findFirst({ where: { id: input.originThreadId,
      channel: { organizationId: actor.tenant.organizationId, members: { some: { userId } } } }, select: { id: true } })
    if (!origin) throw new TaskSetError('TASK_SET_ORIGIN', 'Origin conversation not found.', 404)
  }
  const basis = mergeTaskSetDisclosure({
    classified: true, basisScopes: [{ scopeType: 'user', scopeId: userId }], disclosureSources: [],
  }, source?.disclosure, disclosure)
  return deps.prisma.$transaction(async (tx) => {
    const thread = await tx.thread.create({ data: { channelId: channel.id, title: input.name } })
    const set = await tx.taskSet.create({ data: {
      name: input.name, objective: input.objective, instructions: input.instructions,
      organizationId: actor.tenant.organizationId, ownerUserId: userId,
      executionAgentId: processor.agentId, capacityKey: processor.capacityKey, executionThreadId: thread.id,
      processor: taskSetJson(input.processor), processorPin: taskSetJson(processor.pin),
      source: input.source ? taskSetJson(input.source) : Prisma.DbNull,
      sourceVersionId: input.source?.versionId,
      sourceAttachmentId: source?.attachmentId,
      output: taskSetJson(input.output), receiver: input.receiver ? taskSetJson(input.receiver) : Prisma.DbNull,
      disclosure: taskSetJson(basis),
      launchOrigin: taskSetJson({
        actor: { actorType: 'user', actorId: userId }, tenant: actor.tenant,
        actionContext: { requestId: actor.actionContext.requestId, effectiveUserId: userId,
          ...(actor.actionContext.uoaIdentity ? { uoaIdentity: actor.actionContext.uoaIdentity } : {}) },
      }),
      maxParallelRequests: input.maxParallelRequests ?? 1, maxAttempts: input.maxAttempts ?? 3,
      search: input.search ?? 'none', originThreadId: input.originThreadId,
      originMessageId: input.originMessageId, deliveryStatus: input.receiver ? 'pending' : 'none',
    } })
    if (input.items?.length) await appendTaskSetItems(tx, set.id, input.items, basis)
    await auditTaskSetMutation(tx, actor, set.id, 'created')
    return taskSetRecord(await tx.taskSet.findUniqueOrThrow({ where: { id: set.id } }))
  })
}

export const updateTaskSetForActor = async (
  deps: TaskSetModelDeps, actor: AuthorizedActionContext, id: string, raw: TaskSetUpdate,
  disclosure?: TaskSetDisclosure,
) => {
  const previous = await getTaskSetForActor(deps.prisma, actor, id)
  const patch = TaskSetUpdateSchema.parse(raw)
  validateOutputSource(patch.source === undefined
    ? previous.source ? TaskSetSourceSchema.parse(previous.source) : null : patch.source,
  patch.output ?? TaskSetOutputSchema.parse(previous.output))
  const source = patch.source ? await authorizeTaskSetSource(deps.prisma, actor, patch.source) : null
  if (patch.output && patch.output.kind !== 'journal') await authorizeTaskSetOutput(deps.prisma, actor, patch.output)
  const processor = patch.processor
    ? await resolveTaskSetProcessor(deps, actor, patch.processor)
    : null
  await validateTaskSetReceiver(deps.prisma, actor, patch.receiver)
  return deps.prisma.$transaction(async (tx) => {
    await lockTaskSet(tx, id)
    const set = await tx.taskSet.findUniqueOrThrow({ where: { id } })
    // A finished job whose delivery is blocked may name a receiver that no longer
    // exists, so that one field stays open: the results are already saved.
    const undelivered = set.status === 'completed' && set.deliveryStatus === 'blocked'
    if (undelivered && Object.keys(patch).some((key) => key !== 'receiver')) {
      throw new TaskSetError('TASK_SET_FINISHED', 'This batch job is finished. Only its receiver can change.')
    }
    if (!undelivered && (!['draft', 'paused', 'blocked'].includes(set.status) || set.currentItemId)) {
      throw new TaskSetError('TASK_SET_BUSY', 'Wait for the active item to stop before editing the batch job.')
    }
    if (patch.source !== undefined && (set.totalItems > 0 || set.inputClosedAt)) {
      throw new TaskSetError('TASK_SET_SOURCE_FROZEN', 'The input revision is frozen; create another batch job.')
    }
    const receiverChanged = patch.receiver !== undefined && !isDeepStrictEqual(patch.receiver, set.receiver)
    if (undelivered && receiverChanged) await retireTaskSetHandoff(tx, id)
    const updated = await tx.taskSet.update({ where: { id }, data: {
      ...(patch.name === undefined ? {} : { name: patch.name }),
      ...(patch.objective === undefined ? {} : { objective: patch.objective }),
      ...(patch.instructions === undefined ? {} : { instructions: patch.instructions }),
      ...(processor ? { executionAgentId: processor.agentId, capacityKey: processor.capacityKey,
        processorPin: taskSetJson(processor.pin),
        processor: taskSetJson(patch.processor ?? TaskSetProcessorSchema.parse(previous.processor)) } : {}),
      ...(patch.source === undefined ? {} : { source: patch.source ? taskSetJson(patch.source) : Prisma.DbNull,
        sourceVersionId: patch.source?.versionId ?? null, sourceAttachmentId: source?.attachmentId ?? null }),
      disclosure: taskSetJson(mergeTaskSetDisclosure(set.disclosure, source?.disclosure, disclosure)),
      ...(patch.output ? { output: taskSetJson(patch.output) } : {}),
      ...(patch.receiver === undefined ? {} : { receiver: patch.receiver ? taskSetJson(patch.receiver) : Prisma.DbNull,
        // A finished job sends nothing until its owner chooses Retry delivery.
        deliveryStatus: patch.receiver ? undelivered ? 'blocked' : 'pending' : 'none' }),
      ...(undelivered && receiverChanged ? { reason: null } : {}),
      ...(patch.maxAttempts === undefined ? {} : { maxAttempts: patch.maxAttempts }),
      ...(patch.maxParallelRequests === undefined ? {} : { maxParallelRequests: patch.maxParallelRequests }),
      ...(patch.search === undefined ? {} : { search: patch.search }),
      revision: { increment: 1 },
    } })
    await auditTaskSetMutation(tx, actor, id, 'updated')
    return taskSetRecord(updated)
  })
}
