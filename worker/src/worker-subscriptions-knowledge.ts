import { enqueueQueueJob } from '@nessie/db'
import {
  AttachmentThumbnailJobPayloadSchema,
  ATTACHMENT_THUMBNAIL_TOPIC,
  COMMS_CONTACT_JUDGE_TOPIC,
  COMMS_CONTACT_NAME_EMBED_TOPIC,
  CommsContactJudgeJobPayloadSchema,
  CommsContactNameEmbedJobPayloadSchema,
  CONVERSATION_TITLE_TOPIC,
  ConversationTitleJobPayloadSchema,
  KNOWLEDGE_EMBED_TOPIC,
  KNOWLEDGE_EXTRACT_TOPIC,
  KNOWLEDGE_TRANSFER_TOPIC,
  KnowledgeTransferJobPayloadSchema,
  KnowledgeEmbedJobPayloadSchema,
  KnowledgeExtractJobPayloadSchema,
  MESSAGE_EMBED_TOPIC,
  MessageEmbedJobPayloadSchema,
  TASK_EMBED_TOPIC,
  TaskEmbedJobPayloadSchema,
} from '@nessie/schemas'
import { isLedgerEndpoint } from '@nessie/runtime'
import { executeAttachmentThumbnailJob } from './control/attachment-thumbnail.js'
import { executeKnowledgeEmbedJob } from './control/knowledge-embed.js'
import { executeKnowledgeExtractJob } from './control/knowledge-extract.js'
import { executeKnowledgeTransferJob } from './control/knowledge-transfer.js'
import { executeMessageEmbedJob } from './control/message-embed.js'
import { executeConversationTitleJob } from './control/conversation-title.js'
import { executeCommsContactJudgeJob } from './control/comms-contact-judge.js'
import { executeCommsContactNameEmbedJob } from './control/comms-contact-name-embed.js'
import { executeTaskEmbedJob } from './control/task-embed.js'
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
  SpreadsheetEngineMigrateJobPayloadSchema,
  executeSpreadsheetEngineMigrateJob,
  pruneSpreadsheetOpBatches,
  sweepIdleSpreadsheets,
  sweepStaleSpreadsheetEngines,
} from './control/spreadsheet-sweeps.js'
import {
  createNativeKnowledgeProvider,
  createSpreadsheetModelCache,
  knowledgeEmbeddingJobKey,
  resolvePersistedKnowledgeOrigin,
} from '@nessie/knowledge'
import type { WorkerCoreSubscriptionDeps } from './worker-runtime-types.js'
import { startClaimedTeamSweeps } from './sweeps/runtime.js'

export const registerKnowledgeSubscriptions = (deps: WorkerCoreSubscriptionDeps): { stop: () => void } => {
  const { abortSignal, config, fileService, ledgerIdentity, modelClient, prisma, realtimeTransport, subscribe } = deps
  const ledgerSigningConfigured =
    ledgerIdentity !== null && isLedgerEndpoint(config.model.baseUrl)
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
    const origin = await resolvePersistedKnowledgeOrigin(tx, {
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

const stop = startClaimedTeamSweeps(deps.dispatchRuntime, [
  { kind: 'spreadsheet_idle_compact', intervalMs: SPREADSHEET_SWEEP_INTERVAL_MS,
    continueTarget: async (target) => { await sweepIdleSpreadsheets(prisma, { pageId: target.id }) } },
  { kind: 'spreadsheet_journal_prune', intervalMs: SPREADSHEET_SWEEP_INTERVAL_MS,
    continueTarget: async (target) => { await pruneSpreadsheetOpBatches(prisma, { pageId: target.id }) } },
  { kind: 'spreadsheet_engine_migrate', intervalMs: SPREADSHEET_SWEEP_INTERVAL_MS,
    continueTarget: async (target) => { await sweepStaleSpreadsheetEngines(prisma, { pageId: target.id }) } },
], abortSignal)
subscribe(
  KNOWLEDGE_EMBED_TOPIC,
  async (job) => {
    const payload = KnowledgeEmbedJobPayloadSchema.parse(job.payload)
    await executeKnowledgeEmbedJob({ ledgerSigningConfigured, modelClient, prisma }, payload)
  },
  { signal: abortSignal },
)
subscribe(
  KNOWLEDGE_EXTRACT_TOPIC,
  async (job) => {
    const payload = KnowledgeExtractJobPayloadSchema.parse(job.payload)
    await executeKnowledgeExtractJob({ fileService, modelClient, prisma }, payload)
  },
  { signal: abortSignal },
)
// Subscribed before anything enqueues it, so the consumer side is deployed
// first: a job on a topic no replica has claimed sits in the queue, but a
// payload shape a running replica cannot parse fails the job.
subscribe(
  KNOWLEDGE_TRANSFER_TOPIC,
  async (job) => {
    const payload = KnowledgeTransferJobPayloadSchema.parse(job.payload)
    await executeKnowledgeTransferJob({ fileService, prisma }, payload)
  },
  { signal: abortSignal },
)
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
  return { stop }
}
