import { hasInvestigation } from './investigation-receipts.js'
import { resolveDisclosureViewer } from '@nessie/runtime'
import { resolveDisclosureViewer as resolveRunViewer } from './disclosure-viewer.js'
import { resolveRunLiveEntitlements } from '../run-live-authority.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { fileServiceFor } from '../file-service.js'
import { readMarkdownDocument } from '../pa-tools/knowledge-document-io.js'
import { persistRunBasis, runReplyBasis, runReplyIsRestricted } from './agent-message.js'
import { createCardPreviewRecorder } from './card-preview.js'
import { createDocumentStreamRecorder, type DocumentStreamRecorder } from './document-stream.js'
import { createPageDraftRecorder, withPageDrafts } from './page-draft.js'
import { currentExecutorToken } from './lifecycle.js'
import { createThinkingRecorder, type ThinkingRecorder } from './thinking-recorder.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { resolveRunTeamId } from '../pa-tools/access.js'
import {
  createAgentPresenceRegistry,
  type AgentPresenceRegistry,
} from '../pa-tools/collaboration-presence-registry.js'

/**
 * The two live recorders a run writes into, built together because they are
 * governed by the same two rules: both must exist BEFORE the first provider
 * chunk — a thought or a document delta that arrives with no recorder is simply
 * lost — and every exit path must settle them, including a crash, a cancel and
 * a budget stop. The run job creates them outside its `try` and closes them in
 * its `finally` for exactly that reason.
 *
 * Both consult the run's live disclosure state rather than a snapshot of it:
 * the restriction can be established part-way through a run (the first
 * privileged read), and a recorder that had captured the answer as unrestricted
 * would publish it that way.
 */
export type RunRecorders = {
  documentStream: DocumentStreamRecorder
  /**
   * `deps` with the document stream attached — what the inference and the agent
   * loop take, so a provider chunk reaches the composition without either of
   * them being handed a second parameter.
   */
  executionDeps: ExecutionDependencies
  /** Collaboration presence: the pages this run is on, left together at its end. */
  presence: AgentPresenceRegistry
  thinkingRecorder: ThinkingRecorder
}

export const createRunRecorders = (
  deps: ExecutionDependencies,
  context: RunContext,
  actorContext: RunExecuteJobPayload['actorContext'],
): RunRecorders => {
  const organizationId = String(context.channel.organizationId)
  const effectiveUserId = actorContext.actionContext.effectiveUserId
    ?? (actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null)
  let documentDisclosureViewer: ReturnType<typeof resolveDisclosureViewer> | null = null
  const resolveDocumentDisclosureViewer = () => {
    if (actorContext.actor.actorType === 'user' && effectiveUserId !== actorContext.actor.actorId) {
      return resolveRunViewer(deps.prisma, { actorContext }, organizationId,
        resolveRunTeamId({ actorContext, channel: context.channel }))
    }
    if (documentDisclosureViewer) return documentDisclosureViewer
    documentDisclosureViewer = (async () => {
      const liveEntitlements = effectiveUserId
        ? await resolveRunLiveEntitlements(deps.prisma, {
            organizationId,
            userId: effectiveUserId,
            actorContext: actorContext,
            uoaIdentity: actorContext.actionContext.uoaIdentity,
          })
        : undefined
      return resolveDisclosureViewer(
        deps.prisma,
        organizationId,
        effectiveUserId,
        effectiveUserId
          ? { liveEntitlements, teamId: resolveRunTeamId({ actorContext, channel: context.channel }) }
          : { agentId: context.agent.id, teamId: resolveRunTeamId({ actorContext, channel: context.channel }) },
      )
    })()
    return documentDisclosureViewer
  }
  // The thought log and a document are the run's records, read against its
  // whole basis — a share into this room lifts neither — so their live lanes
  // close on the whole basis too, not on what restricts the reply in its room.
  const restrictedRecord = (): boolean =>
    hasInvestigation(context) || runReplyIsRestricted(context) || runReplyBasis(context).length > 0

  context.cardPreviews = createCardPreviewRecorder({
    isRestricted: () => Boolean(context.mailAutomation || context.emailTriggerReply) || restrictedRecord(),
    runId: context.run.id,
    publish: async (event) => {
      await deps.realtimeTransport.publishSse(context.run.threadId, 'stream.thinking.tool', event)
    },
  })

  // Durable thought log + coalesced live thinking events.
  const thinkingRecorder = createThinkingRecorder({
    isRestricted: restrictedRecord,
    prisma: deps.prisma,
    realtimeTransport: deps.realtimeTransport,
    runId: context.run.id,
    threadId: context.run.threadId,
  })

  // Live document composition (`kb_document_compose`).
  const pageDrafts = createPageDraftRecorder({
    prisma: deps.prisma, realtimeTransport: deps.realtimeTransport, runId: context.run.id,
  })
  const documentStream = withPageDrafts(createDocumentStreamRecorder({
    // Lazy on purpose: the recorders are built before `claimRunForExecution`
    // stamps this execution's token, and every session is opened after it.
    claimToken: () => currentExecutorToken(context.run.id),
    getRestrictionBasis: () => runReplyBasis(context),
    isRestricted: restrictedRecord,
    loadDocument: async (pageId) => readMarkdownDocument(
      deps.prisma,
      fileServiceFor(deps.prisma),
      organizationId,
      pageId,
      {
        consumedSources: context.consumedSources,
        disclosureViewer: await resolveDocumentDisclosureViewer(),
      },
    ),
    prisma: deps.prisma,
    persistRestrictionBasis: (basis) => persistRunBasis(deps.prisma, {
      basis,
      organizationId,
      runId: context.run.id,
    }),
    realtimeTransport: deps.realtimeTransport,
    run: {
      agentId: context.agent.id,
      id: context.run.id,
      organizationId,
      threadId: context.run.threadId,
    },
  }), pageDrafts)

  // Every page this run announced itself on, so its end takes it off them —
  // settled wherever the document stream closes.
  const presence = createAgentPresenceRegistry({
    prisma: deps.prisma,
    publish: async (event, input) => {
      await deps.realtimeTransport.publishDocumentEphemeral(input.pageId, input.organizationId, event, input.data)
    },
  })

  const executionDeps = { ...deps, documentStream, pageDrafts, presence }
  return { documentStream, executionDeps, presence, thinkingRecorder }
}
