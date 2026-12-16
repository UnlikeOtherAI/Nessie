import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { cancelAgentDelegations } from '@nessie/team-admin'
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
  deps: DelegationAuthorityDeps, lineage?: DelegationLineage) => {
  const { source, target } = returning
  const sourceActor = await prepareDelegationViewer({
    actorContext: AuthorizedActionContextSchema.parse(source.actorContext),
    humanAuthorityAdmission: deps.humanAuthority,
  }).catch(error => {
    if (error instanceof DelegationReadDenied) return null
    throw error
  })
  const announce = await commitReturnStop(db, target.rootRunId, run, status, async tx => {
    const disposition = sourceActor
      ? await returnDisposition(tx, returning, lineage, { sourceActor }) : 'silent'
    const notice = disposition === 'silent' ? undefined
      : await postUnavailableReturn(tx, target, disposition === 'answer' ? 'interrupted' : 'access')
    if (status === 'cancelled' && !lineage) await cancelAgentDelegations(tx, {
      organizationId: target.organizationId, cancelledByUserId: null, runId: run.id,
    })
    return notice
  })
  await announce?.(deps.realtimeTransport)
  await cleanupTerminalRun(db, run.id, deps.realtimeTransport ?? null, { mode: 'best-effort' })
}

/** Interrupted returns can only publish fixed copy, including a cancellation
 * after the model has generated partial text. */
export const stopReturningRun = async (deps: ExecutionDependencies, context: RunContext,
  status: 'cancelled' | 'failed') => {
  if (!context.conversationReturn) return false
  await stopConversationReturn(deps.prisma, context.conversationReturn, context.run, status, {
    humanAuthority: deps.humanAuthorityAdmission, realtimeTransport: deps.realtimeTransport,
  }, { basis: context.consumedSources.list(), privateSources: context.consumedSources.privateConversationSources() })
  return true
}
