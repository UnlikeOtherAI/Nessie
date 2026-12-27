import { createLedgerDecisionClient, isLedgerEndpoint, recordInferenceUsage } from '@nessie/runtime'
import { startAgentEmailSweeps } from './control/agent-email/sweeps.js'
import {
  createAgentMailTransport,
  resolveAgentMailReadiness,
} from '@nessie/agent-mail'
import { registerBoardSourceAdaptersFromEnv } from '@nessie/board-source-providers'
import {
  deliverTicketPriorityNotification, projectOwningTeamId, publishTaskActivity, teamScope, TICKET_PRIORITY_NOTIFY_TOPIC,
} from '@nessie/team-admin'
import { registerCommsConnectorsFromEnv } from '@nessie/comms-providers'
import {
  BOARD_SOURCE_HEALTH_ALERT_TOPIC,
  BOARD_SOURCE_SYNC_INCREMENTAL_TOPIC,
  BOARD_SOURCE_SYNC_INITIAL_TOPIC,
  BOARD_SOURCE_WEBHOOK_PROCESS_TOPIC,
  BOARD_SOURCE_WEBHOOKS_RENEW_TOPIC,
  BoardSourceHealthAlertJobPayloadSchema,
  BoardSourceSyncJobPayloadSchema,
  BoardSourceWebhookJobPayloadSchema,
  BoardSourceWebhooksRenewJobPayloadSchema,
  COMMS_SUBSCRIPTIONS_RENEW_TOPIC,
  COMMS_SYNC_INCREMENTAL_TOPIC,
  COMMS_SYNC_INCREMENTAL_SWEEP_TOPIC,
  COMMS_SYNC_INITIAL_TOPIC,
  COMMS_WEBHOOK_PROCESS_TOPIC,
  COMMS_ENDPOINT_SWEEP_TOPIC,
  COMMS_ENDPOINT_SYNC_TOPIC,
  CommsEndpointSweepJobPayloadSchema,
  CommsEndpointSyncJobPayloadSchema,
  CommsIncrementalSweepJobPayloadSchema,
  CommsSubscriptionsRenewJobPayloadSchema,
  CommsSyncIncrementalJobPayloadSchema,
  CommsSyncInitialJobPayloadSchema,
  CommsWebhookProcessJobPayloadSchema,
  AGENT_EMAIL_INBOUND_TOPIC,
  AGENT_EMAIL_RETENTION_TOPIC,
  AGENT_EMAIL_SEND_TOPIC,
  AgentEmailInboundJobPayloadSchema,
  AgentEmailRetentionJobPayloadSchema,
  AgentEmailSendJobPayloadSchema,
  TICKET_WORK_NEWS_TOPIC,
  TICKET_WORK_SESSION_TOPIC,
  TICKET_WORK_STARTED_ACK_TOPIC,
  TICKET_WORK_SWEEP_TOPIC,
  TICKET_WORK_THREAD_MESSAGE_TOPIC,
  TicketWorkNewsJobPayloadSchema,
  TicketWorkSessionJobPayloadSchema,
  TicketWorkStartedAckJobPayloadSchema,
  TicketWorkSweepJobPayloadSchema,
  TicketWorkThreadMessageJobPayloadSchema,
  TRIGGER_DOCUMENT_DISPATCH_TOPIC,
  TRIGGER_TICKET_DISPATCH_TOPIC,
  BOARD_RESEARCH_DISPATCH_TOPIC,
  BoardResearchDispatchJobSchema,
  TriggerDocumentDispatchJobPayloadSchema,
  SupportDispatch,
  TriggerTicketDispatchJobPayloadSchema,
} from '@nessie/schemas'
import {
  executeBoardSourceSync,
} from './control/board-source-sync.js'
import { processBoardSourceWebhook } from './control/board-source-webhook.js'
import { renewBoardSourceWebhooks } from './control/board-source-webhooks-renew.js'
import { writeHealthAlerts } from './control/board-source-health.js'
import {
  executeCommsIncrementalSyncJob,
  executeCommsIncrementalSweepJob,
  executeCommsInitialSyncJob,
  renewCommsSubscriptions,
} from './control/comms-sync.js'
import { processCommsWebhookJob } from './control/comms-webhook.js'
import {
  processAgentEmailInboundJob,
  processAgentEmailRetentionJob,
  processAgentEmailSendJob,
  type AgentEmailJobDeps,
} from './control/agent-email/jobs.js'
import { dispatchDocumentChange } from './control/document-trigger-dispatch.js'
import { dispatchSupportReport } from './control/support-triage.js'
import { dispatchBoardIssueArrived } from './control/board-issue-arrived.js'
import { dispatchTicketEvent } from './control/ticket-trigger-dispatch.js'
import { dispatchBoardResearch } from './control/board-research-dispatch.js'
import { dispatchBoardResearchHandoff } from './control/board-research-handoff.js'
import { dispatchTicketThreadMessage } from './control/ticket-thread-message-dispatch.js'
import { dispatchTicketWorkSession } from './control/ticket-work-session-wake.js'
import { syncTicketWorking } from './run/execute/ticket-working-marker.js'
import { acknowledgeTicketWorkStarted } from './control/ticket-work-started-ack.js'
import { postTicketWorkNews, prepareTicketCardRecipient } from '@nessie/team-admin/ticket-work-conversation'
import { repositoryFeedbackDependencies, sweepRepositoryFeedback } from './control/repository-feedback.js'
import { runTicketWorkSweep } from './control/ticket-work-sweep.js'
import { enqueueBoardSourceHealthAlert } from './queue.js'
import { registerExecutionRunners } from './control/execution.js'
import { sweepCommsEndpoints, syncEnrolledCommsEndpoint } from './control/comms-endpoint-sync.js'
import type { WorkerIntegrationSubscriptionDeps } from './worker-runtime-types.js'

export const registerWorkerIntegrationSubscriptions = async (
  deps: WorkerIntegrationSubscriptionDeps,
): Promise<void> => {
  const {
    abortSignal,
    config,
    encryptionKeyRing,
    fileService,
    modelClient,
    ledgerIdentity,
    pool,
    prisma,
    realtimeTransport,
    runnerLabelPrefix,
    subscribe,
  } = deps

// Individual Communications Connector sync pipeline. Provider adapters plug
// into the shared @nessie/comms-connect registry later; these handlers load a
// connection, resolve its connector (typed error when none is registered),
// run the sync phase, and persist normalized events idempotently.
const commsSyncDeps = {
  prisma, humanAuthorityAdmission: deps.humanAuthorityAdmission,
  realtimeTransport,
  encryptionSecret: encryptionKeyRing,
}

// Register the communications connector adapters into the shared registry so
// sync/renewal jobs can resolve a connector; unset providers stay unregistered
// and their jobs park cleanly on ConnectorNotRegisteredError.
const commsProviders = registerCommsConnectorsFromEnv(process.env)
console.log(
  `[worker] comms connectors registered: ${
    commsProviders.length > 0 ? commsProviders.join(', ') : 'none'
  }`,
)

// Board sources. Unset providers stay unregistered: their connect option is
// never offered and their jobs park with a reason, rather than failing in a
// way that reads like an outage.
const boardProviders = registerBoardSourceAdaptersFromEnv(process.env)
console.log(
  `[worker] board-source adapters registered: ${
    boardProviders.length > 0 ? boardProviders.join(', ') : 'none'
  }`,
)

const boardSourceDeps = {
  prisma, humanAuthority: deps.humanAuthorityAdmission,
  encryptionSecret: encryptionKeyRing,
  publicApiUrl: config.api.publicUrl ?? null,
  enqueueHealthAlert: async (payload: { sourceId: string; revision: number }) => {
    await enqueueBoardSourceHealthAlert(prisma, payload)
  },
  // A source sync has no session; the board's own project names its team.
  publishBoardUpdated: async (input: { organizationId: string; projectId: string }) => {
    if (!realtimeTransport) return
    const teamId = await projectOwningTeamId(prisma, input.projectId)
    if (!teamId) return
    await realtimeTransport
      .publishWs([teamScope(input.organizationId, teamId)], {
        event: 'board.updated',
        data: { projectId: input.projectId },
      })
      .catch(() => undefined)
  },
  fileService,
  publishTaskActivity: async (input: { organizationId: string; projectId: string; taskId: string }) => {
    if (!realtimeTransport) return
    const teamId = await projectOwningTeamId(prisma, input.projectId)
    if (!teamId) return
    // A sync's job brings comments and the files hanging off them.
    await publishTaskActivity(realtimeTransport, { ...input, teamId, changes: ['comments', 'files'] }).catch(() => undefined)
  },
}

for (const topic of [BOARD_SOURCE_SYNC_INITIAL_TOPIC, BOARD_SOURCE_SYNC_INCREMENTAL_TOPIC]) {
  subscribe(
    topic,
    async (job) => {
      const payload = BoardSourceSyncJobPayloadSchema.parse(job.payload)
      await executeBoardSourceSync(boardSourceDeps, payload)
    },
    { signal: abortSignal },
  )
}

subscribe(
  BOARD_SOURCE_WEBHOOK_PROCESS_TOPIC,
  async (job) => {
    const payload = BoardSourceWebhookJobPayloadSchema.parse(job.payload)
    await processBoardSourceWebhook(boardSourceDeps, payload)
  },
  { signal: abortSignal },
)

subscribe(
  BOARD_SOURCE_WEBHOOKS_RENEW_TOPIC,
  async (job) => {
    const payload = BoardSourceWebhooksRenewJobPayloadSchema.parse(job.payload)
    await renewBoardSourceWebhooks(boardSourceDeps, payload)
  },
  { signal: abortSignal },
)

subscribe(
  BOARD_SOURCE_HEALTH_ALERT_TOPIC,
  async (job) => {
    const payload = BoardSourceHealthAlertJobPayloadSchema.parse(job.payload)
    await writeHealthAlerts(prisma, payload)
  },
  { signal: abortSignal },
)

// The priority and its notification job commit together. A transport failure retries
// through the ordinary queue without reporting a failed edit or writing another event.
subscribe(TICKET_PRIORITY_NOTIFY_TOPIC, job => deliverTicketPriorityNotification(realtimeTransport, job.payload),
  { signal: abortSignal })

// Ticket triggers: one TaskEvent, decided for every ticket_changed trigger
// that can see it. Board sources are its busiest producer, beside every
// person's and agent's ticket change (docs/standards/ticket-work.md).
subscribe(
  TRIGGER_TICKET_DISPATCH_TOPIC,
  async (job) => {
    const report = SupportDispatch.safeParse(job.payload)
    if (report.success) {
      await dispatchSupportReport(prisma, report.data, deps.humanAuthorityAdmission)
      return
    }
    const payload = TriggerTicketDispatchJobPayloadSchema.parse(job.payload)
    await dispatchBoardIssueArrived(prisma, payload, { humanAuthorityAdmission: deps.humanAuthorityAdmission })
    await dispatchTicketEvent(prisma, payload, { humanAuthorityAdmission: deps.humanAuthorityAdmission })
  },
  { signal: abortSignal },
)

subscribe(BOARD_RESEARCH_DISPATCH_TOPIC, async job => {
  const payload = BoardResearchDispatchJobSchema.parse(job.payload)
  if (payload.readyEventId) await dispatchBoardResearchHandoff(prisma,
    { ...payload, readyEventId: payload.readyEventId }, deps.humanAuthorityAdmission)
  await dispatchBoardResearch(prisma, payload, deps.humanAuthorityAdmission)
}, { signal: abortSignal })

// Document triggers: the end of one quiet window for one page, decided as one
// review — in the page's ticket's live work, or the page's own thread.
subscribe(
  TRIGGER_DOCUMENT_DISPATCH_TOPIC,
  async (job) => {
    const payload = TriggerDocumentDispatchJobPayloadSchema.parse(job.payload)
    await dispatchDocumentChange(prisma, payload, { humanAuthorityAdmission: deps.humanAuthorityAdmission })
  },
  { signal: abortSignal },
)

// A person's message in a ticket's work thread: a thread_message follow of
// the thread's live work, never an ordinary run.
subscribe(
  TICKET_WORK_THREAD_MESSAGE_TOPIC,
  async (job) => {
    const payload = TicketWorkThreadMessageJobPayloadSchema.parse(job.payload)
    await dispatchTicketThreadMessage(prisma, payload, { humanAuthorityAdmission: deps.humanAuthorityAdmission })
  },
  { signal: abortSignal },
)

// One of a ticket's coding sessions ended a turn, was interrupted, failed or
// closed, as its machine's heartbeat reported: a wake of the ticket's work.
subscribe(
  TICKET_WORK_SESSION_TOPIC,
  async (job) => {
    const payload = TicketWorkSessionJobPayloadSchema.parse(job.payload)
    await dispatchTicketWorkSession(prisma, payload, { humanAuthorityAdmission: deps.humanAuthorityAdmission })
  },
  { signal: abortSignal },
)

// A person's own assignment or move started ticket work: the agent tells them
// so in their conversation with it, as its own message.
subscribe(
  TICKET_WORK_STARTED_ACK_TOPIC,
  async (job) => {
    const payload = TicketWorkStartedAckJobPayloadSchema.parse(job.payload)
    const status = await acknowledgeTicketWorkStarted(prisma, payload)
    if (status !== 'skipped') await syncTicketWorking(prisma, realtimeTransport, payload.workId)
  },
  { signal: abortSignal },
)

// A question or an end settled on ticket work: news under its card in the
// project conversation, after the card if it is missing.
subscribe(
  TICKET_WORK_NEWS_TOPIC,
  async (job) => {
    const payload = TicketWorkNewsJobPayloadSchema.parse(job.payload)
    const recipient = await prepareTicketCardRecipient(prisma, payload)
    const status = await prisma.$transaction((tx) => postTicketWorkNews(tx, { ...payload, push: 'normal', recipient }))
    if (status === 'posted') await syncTicketWorking(prisma, realtimeTransport, payload.workId)
  },
  { signal: abortSignal },
)

// One ticket-work sweep per minute recovers lost deliveries and drains the
// historical machine queue. Old machinesOnly jobs remain valid recovery jobs.
subscribe(
  TICKET_WORK_SWEEP_TOPIC,
  async (job) => {
    const payload = TicketWorkSweepJobPayloadSchema.parse(job.payload)
    await runTicketWorkSweep(prisma, { ...(payload.machinesOnly ? { machinesOnly: true } : {}),
      humanAuthorityAdmission: deps.humanAuthorityAdmission })
    if (!payload.machinesOnly) await sweepRepositoryFeedback(repositoryFeedbackDependencies(deps))
  },
  { signal: abortSignal },
)

subscribe(
  COMMS_SYNC_INITIAL_TOPIC,
  async (job) => {
    const payload = CommsSyncInitialJobPayloadSchema.parse(job.payload)
    await executeCommsInitialSyncJob(commsSyncDeps, payload)
  },
  { signal: abortSignal },
)

subscribe(
  COMMS_ENDPOINT_SWEEP_TOPIC,
  async (job) => {
    await sweepCommsEndpoints(prisma, CommsEndpointSweepJobPayloadSchema.parse(job.payload))
  },
  { signal: abortSignal },
)

subscribe(
  COMMS_ENDPOINT_SYNC_TOPIC,
  async (job) => {
    await syncEnrolledCommsEndpoint({
      prisma, humanAuthorityAdmission: deps.humanAuthorityAdmission,
      assuranceResolver: deps.uoaAssuranceResolver,
      realtimeTransport,
      encryptionSecret: encryptionKeyRing,
      threadTokenSecret: config.auth.secret,
    }, CommsEndpointSyncJobPayloadSchema.parse(job.payload))
  },
  { signal: abortSignal },
)

subscribe(
  COMMS_SYNC_INCREMENTAL_TOPIC,
  async (job) => {
    const payload = CommsSyncIncrementalJobPayloadSchema.parse(job.payload)
    await executeCommsIncrementalSyncJob(commsSyncDeps, payload)
  },
  { signal: abortSignal },
)

subscribe(
  COMMS_SYNC_INCREMENTAL_SWEEP_TOPIC,
  async (job) => {
    const payload = CommsIncrementalSweepJobPayloadSchema.parse(job.payload)
    await executeCommsIncrementalSweepJob(commsSyncDeps, payload)
  },
  { signal: abortSignal },
)

subscribe(
  COMMS_SUBSCRIPTIONS_RENEW_TOPIC,
  async (job) => {
    const payload = CommsSubscriptionsRenewJobPayloadSchema.parse(job.payload)
    await renewCommsSubscriptions(commsSyncDeps, payload)
  },
  { signal: abortSignal },
)

subscribe(
  COMMS_WEBHOOK_PROCESS_TOPIC,
  async (job) => {
    const payload = CommsWebhookProcessJobPayloadSchema.parse(job.payload)
    await processCommsWebhookJob({ prisma }, payload)
  },
  { signal: abortSignal },
)

// Hosted agent mail. The three handlers register only when the deployment is
// configured for it: an unconfigured instance parks nothing and claims
// nothing, and the public inbound route already answers 503 in that state.
const agentMailReadiness = resolveAgentMailReadiness(config.email)
if (agentMailReadiness.ready) {
  const decisionClient = config.model.baseUrl && config.model.apiKey && isLedgerEndpoint(config.model.baseUrl)
    ? createLedgerDecisionClient({ baseUrl: config.model.baseUrl, apiKey: config.model.apiKey,
        requestHeaders: ledgerIdentity
          ? (attribution) => ledgerIdentity.requestHeaders(attribution, { requireUoaIdentity: true }) : undefined,
        recordUsage: (invocations, attribution) => recordInferenceUsage(prisma, { attribution, invocations }),
      }) : undefined
  const agentEmailDeps: AgentEmailJobDeps = {
    humanAuthorityAdmission: deps.humanAuthorityAdmission,
    config: agentMailReadiness.config,
    modelClient,
    decisionClient,
    pool,
    files: fileService,
    prisma,
    realtimeTransport,
    transport: createAgentMailTransport(agentMailReadiness.config),
  }

  startAgentEmailSweeps({ ...agentEmailDeps, abortSignal })

  subscribe(
    AGENT_EMAIL_INBOUND_TOPIC,
    async (job) => {
      const payload = AgentEmailInboundJobPayloadSchema.parse(job.payload)
      await processAgentEmailInboundJob(agentEmailDeps, payload)
    },
    { signal: abortSignal },
  )

  subscribe(
    AGENT_EMAIL_SEND_TOPIC,
    async (job) => {
      const payload = AgentEmailSendJobPayloadSchema.parse(job.payload)
      await processAgentEmailSendJob(agentEmailDeps, payload)
    },
    { signal: abortSignal },
  )

  subscribe(
    AGENT_EMAIL_RETENTION_TOPIC,
    async (job) => {
      const payload = AgentEmailRetentionJobPayloadSchema.parse(job.payload)
      await processAgentEmailRetentionJob(agentEmailDeps, payload)
    },
    { signal: abortSignal },
  )
} else {
  console.info('[worker.agent-email] disabled', { missing: agentMailReadiness.missing })
}

await registerExecutionRunners(prisma, {
  labelPrefix: runnerLabelPrefix,
})
}
