import {
  createNativeKnowledgeProvider,
  knowledgeEmbeddingJobKey,
  mergeVersionDisclosure,
  type KnowledgePageVersionDisclosureInput,
  type KnowledgeProvider,
} from '@nessie/knowledge'
import {
  KNOWLEDGE_EMBED_TOPIC,
  type KnowledgeInferenceOrigin,
} from '@nessie/schemas'
import { documentTriggerOnPagePublished, documentTriggerOnVersionCreated } from '@nessie/team-admin'
import { enqueueQueueJob } from '../../queue.js'
import { fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import type { BoardResearchDossierOperation } from '../board-research-dossier.js'
import { versionDisclosureFromConsumedSources } from './knowledge-basis.js'

export const buildWorkerKnowledgeOrigin = (
  context: BuiltinToolRuntimeContext,
): KnowledgeInferenceOrigin | null => {
  const userId =
    context.run.originatingUserId
    ?? context.actorContext.actionContext.effectiveUserId
    ?? (
      context.actorContext.actor.actorType === 'user'
        ? context.actorContext.actor.actorId
        : null
    )
  const teamId =
    context.actorContext.tenant.teamId
    ?? context.actorContext.actionContext.teamId
    ?? null
  if (!userId || !teamId) {
    return null
  }
  return {
    actorId: context.actorContext.actor.actorId,
    actorType: context.actorContext.actor.actorType,
    agentId: context.agentId,
    correlationId: context.actorContext.actionContext.correlationId,
    requestId: context.actorContext.actionContext.requestId,
    runId: context.run.id,
    teamId,
    ...(context.actorContext.actionContext.uoaIdentity
      ? { uoaIdentity: context.actorContext.actionContext.uoaIdentity }
      : {}),
    userId,
  }
}

/** Resolves the sink at the version mutation boundary, never at provider setup. */
export const mergeCurrentWorkerVersionDisclosure = (
  context: Pick<BuiltinToolRuntimeContext, 'consumedSources'>,
  input: KnowledgePageVersionDisclosureInput,
): KnowledgePageVersionDisclosureInput =>
  mergeVersionDisclosure(input, versionDisclosureFromConsumedSources(context))

// Knowledge provider for worker tools, with the same transactional
// knowledge.embed enqueue the api wires (api/src/routes/knowledge-base-access.ts)
// — without it, agent-authored drafts would be chunked but never embedded and
// stay invisible to semantic search. Both sides call their local
// enqueueQueueJob; the underlying insert lives in each process today (known,
// pre-existing duplication of the queue write itself).
//
// This is the provider BEFORE the run's consumed basis is merged into its
// version writes. Only a writer whose text did not come from the run may use
// it directly: the Agent Store hire writes a listing's published text into a
// new agent's home with an empty basis, exactly as the install route does
// (docs/standards/agent-store.md → "Installing and learning"). Run-authored
// content always crosses `createWorkerKnowledgeProvider` below.
export const createWorkerNativeKnowledgeProvider = (
  context: BuiltinToolRuntimeContext,
  operation?: { boardResearchDossier: BoardResearchDossierOperation },
): KnowledgeProvider => createNativeKnowledgeProvider(context.prisma, {
  onPackageChanged: async event => {
    await context.realtimeTransport.publishDocumentEphemeral(event.pageId, event.organizationId, 'package.changed', {
      pageId: event.pageId, revision: event.revision,
    })
  },
  readMarkdownAttachment: async (attachmentId, organizationId) => {
    const opened = await fileServiceFor(context.prisma).openStream(attachmentId, organizationId)
    return opened?.stream ?? null
  },
  onVersionChunksReplaced: async (tx, event) => {
    if (event.inferenceOrigin === null) return
    const origin = event.inferenceOrigin ?? buildWorkerKnowledgeOrigin(context)
    if (!origin) {
      throw new Error(
        'KNOWLEDGE_INFERENCE_ORIGIN_REQUIRED: '
        + 'agent knowledge indexing requires an originating user and team',
      )
    }
    await enqueueQueueJob(tx, {
      idempotencyKey: knowledgeEmbeddingJobKey(
        event.pageId,
        event.versionId,
        context.modelClient?.embeddingModel ?? 'unresolved',
      ),
      payload: { ...event, origin },
      topic: KNOWLEDGE_EMBED_TOPIC,
    })
  },
  // An agent's save opens a watching document trigger's quiet window like
  // anybody's: whether it wakes an agent is the dispatcher's decision, and
  // its own saves must still move the marker the next review starts from.
  onVersionCreated: async (tx, event) => {
    await operation?.boardResearchDossier.consume(tx, event)
    await documentTriggerOnVersionCreated(tx, event)
  },
  // A publish an agent's tool makes (kb_document_compose, kb_document_edit)
  // opens the window of a document trigger that fires on publish, as a
  // person's publish does.
  onPagePublished: documentTriggerOnPagePublished,
})

export const createWorkerKnowledgeProvider = (
  context: BuiltinToolRuntimeContext,
  operation?: { boardResearchDossier: BoardResearchDossierOperation },
): KnowledgeProvider => {
  const native = createWorkerNativeKnowledgeProvider(context, operation)
  const withRunDisclosure = (input: KnowledgePageVersionDisclosureInput) =>
    mergeCurrentWorkerVersionDisclosure(context, input)

  // Every worker-owned version writer crosses this one adapter. The consumed
  // basis is read at mutation time, after a tool's reads, so neither draft
  // writes nor metadata-only updates can omit newly consumed private sources.
  return {
    ...native,
    addFileVersion: (input) => native.addFileVersion({ ...input, ...withRunDisclosure(input) }),
    createPage: (input) => native.createPage({ ...input, ...withRunDisclosure(input) }),
    restoreVersion: (input) => native.restoreVersion({ ...input, ...withRunDisclosure(input) }),
    updatePage: (pageId, input) => native.updatePage(pageId, {
      ...input,
      ...withRunDisclosure(input),
    }),
  }
}
