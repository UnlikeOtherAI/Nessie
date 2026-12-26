import {
  createNativeKnowledgeProvider,
  knowledgeEmbeddingJobKey,
  mergeVersionDisclosure,
  type KnowledgePageVersionDisclosureInput,
  type KnowledgeProvider,
} from '@nessie/knowledge'
import {
  KNOWLEDGE_EMBED_TOPIC,
  TICKET_WORK_PURPOSE,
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
export const createWorkerKnowledgeProvider = (
  context: BuiltinToolRuntimeContext,
  operation?: { boardResearchDossier: BoardResearchDossierOperation },
): KnowledgeProvider => {
  const native = createNativeKnowledgeProvider(context.prisma, {
    onPackageChanged: async event => {
      await context.realtimeTransport.publishDocumentEphemeral(event.pageId, event.organizationId, 'package.changed', {
        pageId: event.pageId, revision: event.revision,
      })
    },
    // An agent's saved HTML reaches the windows that have the file open, as a person's upload does.
    onFileChanged: async ({ pageId, organizationId }) => {
      await context.realtimeTransport.publishDocumentEphemeral(pageId, organizationId, 'file.changed', { pageId })
    },
    readMarkdownAttachment: async (attachmentId, organizationId) => {
      const opened = await fileServiceFor(context.prisma).openStream(attachmentId, organizationId)
      return opened?.stream ?? null
    },
    onVersionChunksReplaced: async (tx, event) => {
      if (event.inferenceOrigin === null) return
      const origin = event.inferenceOrigin ?? buildWorkerKnowledgeOrigin(context)
      if (!origin) {
        // Ticket work has no person whose embedding this could be. The document
        // is saved and found by its words; a person's next save embeds it.
        if (context.actorContext.actionContext.purpose === TICKET_WORK_PURPOSE) return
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
        ) + (event.draftRevision ? `:draft:${event.draftRevision}` : ''),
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
