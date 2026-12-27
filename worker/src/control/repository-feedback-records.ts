import { Prisma } from '@prisma/client'
import { createMcpSecretResolver, devT3Connection } from '@nessie/mcp-manage'
import type { RepositoryFeedbackHistory } from '@nessie/schemas'
import { z } from 'zod'
import { publisher } from '../run/dev-ticket-pull-request.js'
import type { TicketWriter } from '../run/dev-ticket-writer.js'
import { ticketWorkspaces } from '../run/dev-ticket-workspace.js'
import { repositoryFeedbackSnapshot, type RepositoryFeedbackSnapshot } from '../run/repository-feedback-read.js'
import type { WorkerSweepDeps } from '../worker-runtime-types.js'
import { createTicketWorkSeam } from './ticket-work.js'
import { feedbackSource, type FeedbackClaim, type FeedbackScope } from './repository-feedback-scope.js'

const uuid = z.string().uuid()
const storedRequest = z.object({ key: uuid, historyId: uuid, triggerId: uuid, generation: uuid,
  launchRevision: z.string(),
  workRevision: z.string(), dispatching: z.boolean().optional(), lookupAfter: z.number().int().optional(),
  phase: z.enum(['armed', 'dispatching', 'absent', 'refused']).optional(),
  message: z.string().max(20_000),
  snapshot: repositoryFeedbackSnapshot, deliveredSnapshot: repositoryFeedbackSnapshot })
const request = storedRequest.transform(({ dispatching, ...row }) => ({
  ...row, phase: row.phase ?? (dispatching ? 'dispatching' : 'armed'),
}))

export const stateSchema = z.object({ settledMerge: z.string().optional(), mergeWake: z.string().optional(),
  conflictWake: z.string().optional(), snapshot: repositoryFeedbackSnapshot.optional(),
  notified: repositoryFeedbackSnapshot.optional(), outbox: request.optional(),
  historyId: uuid.optional(), generation: uuid.optional(), launchRevision: z.string().optional(),
  status: z.enum(['unverified', 'confirmed']).optional(), readAfter: z.string().datetime().optional() })
export type FeedbackState = z.infer<typeof stateSchema>
export type FeedbackRequest = NonNullable<FeedbackState['outbox']>
export const stateOf = (scope: FeedbackScope) => stateSchema.parse(scope.state ?? {})

type Dependencies = Pick<WorkerSweepDeps, 'prisma' | 'encryptionKeyRing' | 'humanAuthorityAdmission' | 'abortSignal'>

export const repositoryFeedbackDependencies = (deps: Dependencies) => ({
  db: deps.prisma, encryption: deps.encryptionKeyRing, routes: ticketWorkspaces,
  resolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
  seam: createTicketWorkSeam(deps.prisma, deps.humanAuthorityAdmission),
  host: (route: Parameters<typeof publisher>[0]) => publisher(route, { maxReadBytes: 8 * 1024 * 1024 }),
  connect: devT3Connection, abort: deps.abortSignal,
})
export type FeedbackDeps = ReturnType<typeof repositoryFeedbackDependencies>

export const save = async (tx: Prisma.TransactionClient, claim: FeedbackClaim, state: FeedbackState) => {
  await tx.devTicketWriter.updateMany({ where: { id: claim.id, feedbackClaim: claim.token },
    data: { feedbackState: state as Prisma.InputJsonObject } })
}

export const history = (scope: Pick<FeedbackScope, 'writer'>, status: RepositoryFeedbackHistory['status'], input?: {
  snapshot: RepositoryFeedbackSnapshot; changed: number; objections: number
}): RepositoryFeedbackHistory => ({ kind: 'repositoryFeedback', status, number: scope.writer.prNumber!,
  ...(input ? { state: input.snapshot.state, changed: input.changed, objections: input.objections } : {}) })

export const recordFeedbackEvent = (tx: Prisma.TransactionClient, writer: TicketWriter, triggerId: string,
  payload: RepositoryFeedbackHistory) => tx.taskEvent.create({ data: { taskId: writer.taskId,
  eventType: payload.status === 'unverified' ? 'repository_feedback_unverified'
    : payload.status === 'sent' ? 'repository_feedback_sent' : 'repository_feedback',
  payload: { origin: { kind: 'system' }, ...payload, triggerId, teamId: writer.teamId, projectId: writer.projectId },
} })

export const updateHistory = async (tx: Prisma.TransactionClient, id: string, status: RepositoryFeedbackHistory['status']) => {
  const pending = status === 'waiting'
  await tx.$executeRaw`UPDATE agent_trigger_deliveries SET
    status = ${pending ? 'pending' : status === 'superseded' ? 'skipped' : 'delivered'}::"AgentTriggerDeliveryStatus",
    delivered_at = ${pending ? null : new Date()}, payload = payload || jsonb_build_object('status', ${status}::text)
    WHERE id = ${id}::uuid AND source = ${feedbackSource} AND status = 'pending'`
}
