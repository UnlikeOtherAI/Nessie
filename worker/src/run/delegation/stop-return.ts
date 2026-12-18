import { AuthorizedActionContextSchema } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { commitReturnStop } from './return-recovery.js'
import { cleanupTerminalRun } from '../execute/terminal-cleanup.js'
import type { ExecutionDependencies, RunContext } from '../execute/types.js'
import { returnDisposition, postUnavailableReturn, type PendingConversationReturn } from './conversation-return.js'
import { DelegationReadDenied, prepareDelegationViewer, type DelegationLineage } from './records.js'
import type { DelegationAuthorityDeps } from './specialist-authority.js'

/** The same root message id settles success, interruption and loss of access.
 * A pre-model refusal must also own the run. Take its claim inside the
 * transaction, so a queued replay cannot stop another worker's live attempt. */
export const stopConversationReturn = async (db: PrismaClient, returning: PendingConversationReturn,
  run: { id: string; personalInferenceSnapshot?: unknown }, status: 'cancelled' | 'failed',
  deps: DelegationAuthorityDeps, lineage?: DelegationLineage, pickup?: { recoverFromToken?: string | null }) => {
  const { source, target } = returning
  const sourceActor = await prepareDelegationViewer({
    actorContext: AuthorizedActionContextSchema.parse(source.actorContext),
    humanAuthorityAdmission: deps.humanAuthority,
  }).catch(error => {
    if (error instanceof DelegationReadDenied) return null
    throw error
  })
  const { notice, outcome } = await commitReturnStop(db, target.rootRunId, run, status, async tx => {
    const disposition = sourceActor
      ? await returnDisposition(tx, returning, lineage, { sourceActor }) : 'silent'
    if (disposition !== 'silent') {
      return postUnavailableReturn(tx, target, disposition === 'answer' ? 'interrupted' : 'access')
    }
  }, pickup)
  await notice?.(deps.realtimeTransport)
  await cleanupTerminalRun(db, run.id, deps.realtimeTransport ?? null, { mode: 'best-effort' })
  return outcome
}

/** Interrupted returns can only publish fixed copy, including a cancellation
 * after the model has generated partial text. */
export const stopReturningRun = async (deps: ExecutionDependencies, context: RunContext,
  status: 'cancelled' | 'failed') => {
  if (!context.conversationReturn) return false
  return stopConversationReturn(deps.prisma, context.conversationReturn, context.run, status, {
    humanAuthority: deps.humanAuthorityAdmission, realtimeTransport: deps.realtimeTransport,
  }, {
    basis: context.consumedSources.list(),
    privateSources: context.consumedSources.privateConversationSources(),
  }, context)
}
