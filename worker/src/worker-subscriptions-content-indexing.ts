import { startRetiredAgentDocumentSweep } from './control/retired-agent-documents.js'
import { enqueueQueueJob, withSweepLock } from '@nessie/db'
import { generateAgentConversationSuggestions } from '@nessie/team-admin'
import {
  AGENT_HOME_SUGGESTIONS_TOPIC,
  AgentHomeSuggestionsJobPayloadSchema,
  KNOWLEDGE_EMBED_TOPIC,
  KNOWLEDGE_DRAFT_FILE_CLEANUP_TOPIC,
  KnowledgeDraftFileCleanupSchema,
  KNOWLEDGE_EXTRACT_TOPIC,
  KNOWLEDGE_TRANSFER_TOPIC,
  LEGACY_KNOWLEDGE_TRANSFER_TOPIC,
  KnowledgeEmbedJobPayloadSchema,
  KnowledgeExtractJobPayloadSchema,
  KnowledgeTransferJobPayloadSchema,
  MESSAGE_EMBED_TOPIC,
  MessageEmbedJobPayloadSchema,
  CONVERSATION_TITLE_TOPIC,
  ConversationTitleJobPayloadSchema,
  COMMS_CONTACT_NAME_EMBED_TOPIC,
  CommsContactNameEmbedJobPayloadSchema,
  COMMS_CONTACT_JUDGE_TOPIC,
  COMMS_CRM_SUGGESTION_REVIEW_TOPIC,
  COMMS_MESSAGE_SCREENING_TOPIC,
  CommsContactJudgeJobPayloadSchema,
  TASK_EMBED_TOPIC,
  TaskEmbedJobPayloadSchema,
  ATTACHMENT_THUMBNAIL_TOPIC,
  AttachmentThumbnailJobPayloadSchema,
  AUTHORIZED_TEAM_DATA_IMPORT_TOPIC, TEAM_DATA_IMPORT_TOPIC,
  TeamDataImportJobPayloadSchema,
} from '@nessie/schemas'
import { executeAttachmentThumbnailJob } from './control/attachment-thumbnail.js'
import { executeTeamDataImportJob } from './control/team-data-import.js'
import { executeKnowledgeEmbedJob } from './control/knowledge-embed.js'
import { executeKnowledgeExtractJob } from './control/knowledge-extract.js'
import { releaseAbandonedTransferStamps } from './control/knowledge-transfer-recovery.js'
import { executeKnowledgeTransferJob } from './control/knowledge-transfer.js'
import { executeMessageEmbedJob } from './control/message-embed.js'
import { executeConversationTitleJob } from './control/conversation-title.js'
import { executeCommsContactJudgeJob } from './control/comms-contact-judge.js'
import { executeCommsCrmSuggestionReview } from './control/comms-crm-suggestion-review.js'
import { executeCommsMessageScreening } from './control/comms-message-screening.js'
import { executeSalesClassification } from './control/sales-lifecycle/evaluate.js'
import { SALES_TOPIC } from './control/sales-lifecycle/queue.js'
import { executeCommsContactNameEmbedJob } from './control/comms-contact-name-embed.js'
import { executeTaskEmbedJob } from './control/task-embed.js'
import { executeSystemToolFeedbackEmbed, sweepSystemToolFeedbackEmbeddings } from './control/system-tool-feedback-embed.js'
import { SYSTEM_TOOL_FEEDBACK_EMBED_TOPIC, SystemToolFeedbackEmbedPayloadSchema } from '@nessie/schemas'
import {
  SPREADSHEET_COMPACT_TOPIC,
  SpreadsheetCompactJobPayloadSchema,
  executeSpreadsheetCompactJob,
} from './control/spreadsheet-compact.js'
import {
  SPREADSHEET_IMPORT_TOPIC,
  SpreadsheetImportJobPayloadSchema,
  executeSpreadsheetImportJob,
} from './control/spreadsheet-import.js'
import {
  SPREADSHEET_ENGINE_MIGRATE_TOPIC,
  SPREADSHEET_SWEEP_INTERVAL_MS,
  SPREADSHEET_SWEEP_LOCK,
  SpreadsheetEngineMigrateJobPayloadSchema,
  executeSpreadsheetEngineMigrateJob,
  pruneSpreadsheetOpBatches,
  sweepIdleSpreadsheets,
  sweepStaleSpreadsheetEngines,
} from './control/spreadsheet-sweeps.js'
import {
  createNativeKnowledgeProvider,
  purgeArchiveFileCleanups,
  createSpreadsheetModelCache,
  knowledgeEmbeddingJobKey,
  resolvePersistedKnowledgeOrigin,
} from '@nessie/knowledge'
import type { WorkerCoreSubscriptionDeps } from './worker-runtime-types.js'
import { ReferencedAttachmentError, type DecisionModelClient } from '@nessie/runtime'
import { DOCUMENT_EXTRACT_TOPIC, DOCUMENT_INDEX_TOPIC, DocumentExtractJobPayloadSchema } from '@nessie/schemas'
import { executeDocumentExtractJob } from './control/document-extract.js'
import { executeDocumentIndexJob } from './control/document-index.js'

/** Content indexing and workbook housekeeping share one process-local cache. */
export const registerContentIndexingSubscriptions = (
  deps: WorkerCoreSubscriptionDeps, ledgerSigningConfigured: boolean,
  decisionClient?: DecisionModelClient,
): void => {
  const { abortSignal, fileService, ledgerIdentity, modelClient, pool, prisma, realtimeTransport, subscribe,
    teamData } = deps
  startRetiredAgentDocumentSweep({ prisma, files: fileService, pool, abortSignal })
  subscribe(SALES_TOPIC, async job => {
    await executeSalesClassification({ prisma, decisionClient, humanAuthority: deps.humanAuthorityAdmission,
      assuranceResolver: deps.uoaAssuranceResolver }, job.payload, job.id, abortSignal)
  }, { signal: abortSignal })
  subscribe(DOCUMENT_EXTRACT_TOPIC, async job => {
    await executeDocumentExtractJob({ prisma, fileService, ledgerIdentity, signal: abortSignal },
      DocumentExtractJobPayloadSchema.parse(job.payload))
  }, { signal: abortSignal, concurrency: 1 })
  subscribe(DOCUMENT_INDEX_TOPIC, async job => {
    await executeDocumentIndexJob({ prisma, modelClient, signal: abortSignal, jobId: job.id },
      KnowledgeExtractJobPayloadSchema.parse(job.payload))
  }, { signal: abortSignal })
  subscribe(SYSTEM_TOOL_FEEDBACK_EMBED_TOPIC, async (job) => {
    if (!modelClient) throw new Error('Feedback embeddings require a configured model client.')
    await executeSystemToolFeedbackEmbed({ modelClient, prisma },
      SystemToolFeedbackEmbedPayloadSchema.parse(job.payload))
  }, { signal: abortSignal })
  // One model cache for this process, shared by both spreadsheet jobs: closure
  // state of this registration, never module scope. A busy page compacted twice
  // in a minute is loaded once.
  const spreadsheetCache = createSpreadsheetModelCache()
  const spreadsheetProvider = createNativeKnowledgeProvider(prisma, {
    readMarkdownAttachment: async (attachmentId, organizationId) =>
      (await fileService.openStream(attachmentId, organizationId))?.stream ?? null,
    // The same indexing seam the api wires, so a version this process writes is
    // embedded like every other one. Without it a compacted or imported
    // spreadsheet would be chunked and then never searchable — the chunks land,
    // the embeddings never do, and nothing says so.
    //
    // Enqueued inside the save transaction: the job becomes visible only when
    // the version and its chunk rows commit. A version whose page has no team
    // has no resolvable origin and is skipped rather than failing the save —
    // exactly what the markdown backfill does with the same case.
    onVersionChunksReplaced: async (tx, event) => {
      if (event.inferenceOrigin === null) return
      const origin = event.inferenceOrigin ?? await resolvePersistedKnowledgeOrigin(tx, {
        organizationId: event.organizationId,
        pageId: event.pageId,
        systemComponent: 'spreadsheet-indexer',
        versionId: event.versionId,
      })
      if (!origin) return
      await enqueueQueueJob(tx, {
        idempotencyKey: knowledgeEmbeddingJobKey(
          event.pageId,
          event.versionId,
          modelClient?.embeddingModel ?? 'unresolved',
        ),
        payload: { ...event, origin },
        topic: KNOWLEDGE_EMBED_TOPIC,
      })
    },
  })
  const spreadsheetDeps = {
    prisma,
    fileService,
    cache: spreadsheetCache,
    realtime: realtimeTransport,
    createPage: spreadsheetProvider.createPage,
    addFileVersion: spreadsheetProvider.addFileVersion,
  }

  subscribe(
    SPREADSHEET_IMPORT_TOPIC,
    async (job) => {
      await executeSpreadsheetImportJob(
        spreadsheetDeps,
        SpreadsheetImportJobPayloadSchema.parse(job.payload),
      )
    },
    { signal: abortSignal },
  )
  // Tables imports read uploads and Documents files the same way, through this worker's FileService.
  for (const topic of [AUTHORIZED_TEAM_DATA_IMPORT_TOPIC, TEAM_DATA_IMPORT_TOPIC]) {
    subscribe(topic, async job => {
      await executeTeamDataImportJob({ prisma, fileService, teamData,
        humanAuthorityAdmission: deps.humanAuthorityAdmission },
        TeamDataImportJobPayloadSchema.parse(job.payload))
    }, { signal: abortSignal })
  }
  subscribe(
    SPREADSHEET_COMPACT_TOPIC,
    async (job) => {
      await executeSpreadsheetCompactJob(
        spreadsheetDeps,
        SpreadsheetCompactJobPayloadSchema.parse(job.payload),
      )
    },
    { signal: abortSignal },
  )
  subscribe(
    SPREADSHEET_ENGINE_MIGRATE_TOPIC,
    async (job) => {
      await executeSpreadsheetEngineMigrateJob(
        spreadsheetDeps,
        SpreadsheetEngineMigrateJobPayloadSchema.parse(job.payload),
      )
    },
    { signal: abortSignal },
  )

  // The spreadsheet sweeps live here rather than in `worker-sweeps.ts` because
  // this is where the spreadsheet deps are: the model cache, the file service
  // and the knowledge provider are closure state of *this* registration, and a
  // second copy of them in the sweep module would be a second cache.
  //
  // One indivisible bounded pass per tick, so the primitive is `withSweepLock`
  // (horizontal-scaling invariant 2). The three sweeps are awaited in sequence
  // and each one catches its own failure, so a database error in the prune does
  // not stop the engine migration behind it.
  let spreadsheetSweepInFlight = false
  const spreadsheetSweepInterval = setInterval(() => {
    if (spreadsheetSweepInFlight || abortSignal.aborted) return
    spreadsheetSweepInFlight = true
    void withSweepLock(pool, SPREADSHEET_SWEEP_LOCK, async () => {
      for (const [label, run] of [
        ['system-tool-feedback', async () => {
          if (modelClient) await sweepSystemToolFeedbackEmbeddings(prisma, modelClient.embeddingModel)
        }],
        ['abandoned-transfer', () => releaseAbandonedTransferStamps(prisma)],
        ['archive-file-cleanup', () => purgeArchiveFileCleanups(prisma, fileService, { folderSync: false })],
        ['idle-compact', () => sweepIdleSpreadsheets(prisma)],
        ['prune', () => pruneSpreadsheetOpBatches(prisma)],
        ['engine-migrate', () => sweepStaleSpreadsheetEngines(prisma)],
      ] as const) {
        try {
          await run()
        } catch (error) {
          console.error(`[worker.spreadsheet-sweeps] ${label} failed`, error)
        }
      }
    })
      .catch((error: unknown) => {
        console.error('[worker.spreadsheet-sweeps] failed', error)
      })
      .finally(() => {
        spreadsheetSweepInFlight = false
      })
  }, SPREADSHEET_SWEEP_INTERVAL_MS)
  abortSignal.addEventListener('abort', () => clearInterval(spreadsheetSweepInterval), { once: true })
  subscribe(
    KNOWLEDGE_EMBED_TOPIC,
    async (job) => {
      const payload = KnowledgeEmbedJobPayloadSchema.parse(job.payload)
      await executeKnowledgeEmbedJob({ ledgerSigningConfigured, modelClient, prisma }, payload)
    },
    { signal: abortSignal },
  )
  subscribe(
    KNOWLEDGE_DRAFT_FILE_CLEANUP_TOPIC,
    async job => {
      const { attachmentId, ...actor } = KnowledgeDraftFileCleanupSchema.parse(job.payload)
      await fileService.delete(attachmentId, actor.organizationId, actor, undefined,
        { onlyUnreferenced: true }).catch(error => {
        if (!(error instanceof ReferencedAttachmentError)) throw error
      })
    },
    { signal: abortSignal },
  )
  subscribe(
    KNOWLEDGE_EXTRACT_TOPIC,
    async (job) => {
      const payload = KnowledgeExtractJobPayloadSchema.parse(job.payload)
      await executeKnowledgeExtractJob({ fileService, ledgerIdentity, modelClient, prisma }, payload)
    },
    { signal: abortSignal },
  )
  // Subscribed before anything enqueues it, so the consumer side is deployed
  // first: a job on a topic no replica has claimed sits in the queue, but a
  // payload shape a running replica cannot parse fails the job.
  for (const topic of [KNOWLEDGE_TRANSFER_TOPIC, LEGACY_KNOWLEDGE_TRANSFER_TOPIC]) {
    subscribe(topic, async job => {
      const payload = KnowledgeTransferJobPayloadSchema.parse(job.payload)
      await executeKnowledgeTransferJob({ fileService, prisma, humanAuthorityAdmission: deps.humanAuthorityAdmission,
        jobId: job.id, jobAttempt: job.attempt }, payload)
    }, { signal: abortSignal })
  }
  subscribe(
    MESSAGE_EMBED_TOPIC,
    async (job) => {
      const payload = MessageEmbedJobPayloadSchema.parse(job.payload)
      await executeMessageEmbedJob({ ledgerSigningConfigured, modelClient, prisma }, payload)
    },
    { signal: abortSignal },
  )
  // A conversation's short title, enqueued with the first message that named it.
  subscribe(
    CONVERSATION_TITLE_TOPIC,
    async (job) => {
      const payload = ConversationTitleJobPayloadSchema.parse(job.payload)
      await executeConversationTitleJob(
        { ledgerSigningConfigured, modelClient, prisma, realtime: realtimeTransport },
        payload,
      )
    },
    { signal: abortSignal },
  )
  // An agent home's suggested questions, enqueued by the home's read when it
  // claimed the hourly attempt; saved only while that claim stands.
  subscribe(
    AGENT_HOME_SUGGESTIONS_TOPIC,
    async (job) => {
      await generateAgentConversationSuggestions(
        { humanAuthorityAdmission: deps.humanAuthorityAdmission, ledgerSigningConfigured, modelClient, prisma },
        AgentHomeSuggestionsJobPayloadSchema.parse(job.payload),
      )
    },
    { signal: abortSignal },
  )
  // A contact identity's sender name, then the model-judged shortlist it opens
  // (docs/plans/2026-09-28-comms/contact-identities/suggestions.md §6).
  subscribe(
    COMMS_CONTACT_NAME_EMBED_TOPIC,
    async (job) => {
      const payload = CommsContactNameEmbedJobPayloadSchema.parse(job.payload)
      await executeCommsContactNameEmbedJob({ ledgerSigningConfigured, modelClient, prisma }, payload)
    },
    { signal: abortSignal },
  )
  subscribe(
    COMMS_CONTACT_JUDGE_TOPIC,
    async (job) => {
      const payload = CommsContactJudgeJobPayloadSchema.parse(job.payload)
      await executeCommsContactJudgeJob({ ledgerIdentity, ledgerSigningConfigured, prisma }, payload)
    },
    { signal: abortSignal },
  )
  subscribe(
    COMMS_CRM_SUGGESTION_REVIEW_TOPIC,
    async (job) => executeCommsCrmSuggestionReview({ prisma, decisionClient,
      ledgerIdentity, ledgerSigningConfigured, realtime: realtimeTransport }, job.payload),
    { signal: abortSignal },
  )
  // Each inbound customer message's screening (docs/standards/clients-records.md → "Screening").
  subscribe(
    COMMS_MESSAGE_SCREENING_TOPIC,
    async (job) => executeCommsMessageScreening({ prisma, decisionClient }, job.payload, abortSignal),
    { signal: abortSignal },
  )
  subscribe(
    TASK_EMBED_TOPIC,
    async (job) => {
      const payload = TaskEmbedJobPayloadSchema.parse(job.payload)
      await executeTaskEmbedJob({ ledgerSigningConfigured, modelClient, prisma }, payload)
    },
    { signal: abortSignal },
  )
  subscribe(
    ATTACHMENT_THUMBNAIL_TOPIC,
    async (job) => {
      const payload = AttachmentThumbnailJobPayloadSchema.parse(job.payload)
      await executeAttachmentThumbnailJob({ fileService, prisma }, payload)
    },
    { signal: abortSignal },
  )
}
