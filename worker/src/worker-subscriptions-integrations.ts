import { listIncrementalPollingConnectors } from '@nessie/comms-connect'
import { bindServiceToWorkerClaims } from './authority/claim-services.js'
import { runClaimedTeamSweep, startClaimedTeamSweeps, type TeamSweep } from './sweeps/runtime.js'
import {
  createAgentMailTransport,
  resolveAgentMailReadiness,
} from '@nessie/agent-mail'
import { registerBoardSourceAdaptersFromEnv } from '@nessie/board-source-providers'
import { publishTaskActivity } from '@nessie/team-admin'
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
  COMMS_SUBSCRIPTIONS_RENEW_TOPIC,
  COMMS_SYNC_INCREMENTAL_TOPIC,
  COMMS_SYNC_INCREMENTAL_SWEEP_TOPIC,
  COMMS_SYNC_INITIAL_TOPIC,
  COMMS_WEBHOOK_PROCESS_TOPIC,
  COMMS_ENDPOINT_SWEEP_TOPIC,
  COMMS_ENDPOINT_SYNC_TOPIC,
  CommsEndpointSyncJobPayloadSchema,
  CommsSyncIncrementalJobPayloadSchema,
  CommsSyncInitialJobPayloadSchema,
  CommsWebhookProcessJobPayloadSchema,
  parseOrganizationId,
  AGENT_EMAIL_INBOUND_TOPIC,
  AGENT_EMAIL_RETENTION_TOPIC,
  AGENT_EMAIL_SEND_TOPIC,
  AgentEmailInboundJobPayloadSchema,
  AgentEmailSendJobPayloadSchema,
  TICKET_WORK_SESSION_TOPIC,
  TICKET_WORK_SWEEP_TOPIC,
  TICKET_WORK_THREAD_MESSAGE_TOPIC,
  TicketWorkSessionJobPayloadSchema,
  TicketWorkThreadMessageJobPayloadSchema,
  TRIGGER_DOCUMENT_DISPATCH_TOPIC,
  TRIGGER_TICKET_DISPATCH_TOPIC,
  TriggerDocumentDispatchJobPayloadSchema,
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
import { dispatchTicketEvent } from './control/ticket-trigger-dispatch.js'
import { dispatchTicketThreadMessage } from './control/ticket-thread-message-dispatch.js'
import { dispatchTicketWorkSession } from './control/ticket-work-session-wake.js'
import { runTicketWorkSweep } from './control/ticket-work-sweep.js'
import { enqueueBoardSourceHealthAlert } from './queue.js'
import { sweepCommsEndpoints, syncEnrolledCommsEndpoint } from './control/comms-endpoint-sync.js'
import type { WorkerIntegrationSubscriptionDeps } from './worker-runtime-types.js'

export const registerWorkerIntegrationSubscriptions = async (
  deps: WorkerIntegrationSubscriptionDeps,
): Promise<{ stop: () => void }> => {
  const {
    abortSignal,
    config,
    encryptionKeyRing,
    fileService,
    prisma,
    realtimeTransport,
    subscribe,
    subscribeControlTick,
    dispatchRuntime,
  } = deps

// Individual Communications Connector sync pipeline. Provider adapters plug
// into the shared @nessie/comms-connect registry later; these handlers load a
// connection, resolve its connector (typed error when none is registered),
// run the sync phase, and persist normalized events idempotently.
const commsSyncDeps = {
  prisma,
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
  prisma,
  encryptionSecret: encryptionKeyRing,
  publicApiUrl: config.api.publicUrl ?? null,
  enqueueHealthAlert: async (payload: { sourceId: string; revision: number }) => {
    await enqueueBoardSourceHealthAlert(prisma, payload)
  },
  publishBoardUpdated: async (input: { organizationId: string; projectId: string }) => {
    if (!realtimeTransport) return
    const scope = {
      kind: 'organization' as const,
      organizationId: parseOrganizationId(input.organizationId),
    }
    await realtimeTransport
      .publishWs([scope], {
        event: 'board.updated',
        data: { projectId: input.projectId },
      })
      .catch(() => undefined)
  },
  fileService,
  publishTaskActivity: async (input: { organizationId: string; projectId: string; taskId: string }) => {
    if (!realtimeTransport) return
    await publishTaskActivity(realtimeTransport, input).catch(() => undefined)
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

const boardRenew: TeamSweep = { kind: 'board_webhook_renew_due', intervalMs: 30_000,
  continueTarget: async (target) => {
    await renewBoardSourceWebhooks(boardSourceDeps, { withinMs: 3 * 24 * 60 * 60_000, sourceId: target.id })
  } }
subscribeControlTick(BOARD_SOURCE_WEBHOOKS_RENEW_TOPIC, () => runClaimedTeamSweep(dispatchRuntime, boardRenew),
  { signal: abortSignal })

subscribe(
  BOARD_SOURCE_HEALTH_ALERT_TOPIC,
  async (job) => {
    const payload = BoardSourceHealthAlertJobPayloadSchema.parse(job.payload)
    await writeHealthAlerts(prisma, payload)
  },
  { signal: abortSignal },
)

// Ticket triggers: one TaskEvent, decided for every ticket_changed trigger
// that can see it. Board sources are its busiest producer, beside every
// person's and agent's ticket change (docs/standards/ticket-work.md).
subscribe(
  TRIGGER_TICKET_DISPATCH_TOPIC,
  async (job) => {
    const payload = TriggerTicketDispatchJobPayloadSchema.parse(job.payload)
    await dispatchTicketEvent(prisma, payload)
  },
  { signal: abortSignal },
)

// Document triggers: the end of one quiet window for one page, decided as one
// review — in the page's ticket's live work, or the page's own thread.
subscribe(
  TRIGGER_DOCUMENT_DISPATCH_TOPIC,
  async (job) => {
    const payload = TriggerDocumentDispatchJobPayloadSchema.parse(job.payload)
    await dispatchDocumentChange(prisma, payload)
  },
  { signal: abortSignal },
)

// A person's message in a ticket's work thread: a thread_message follow of
// the thread's live work, never an ordinary run.
subscribe(
  TICKET_WORK_THREAD_MESSAGE_TOPIC,
  async (job) => {
    const payload = TicketWorkThreadMessageJobPayloadSchema.parse(job.payload)
    await dispatchTicketThreadMessage(prisma, payload)
  },
  { signal: abortSignal },
)

// One of a ticket's coding sessions ended a turn, was interrupted, failed or
// closed, as its machine's heartbeat reported: a wake of the ticket's work.
subscribe(
  TICKET_WORK_SESSION_TOPIC,
  async (job) => {
    const payload = TicketWorkSessionJobPayloadSchema.parse(job.payload)
    await dispatchTicketWorkSession(prisma, payload)
  },
  { signal: abortSignal },
)

// The periodic ticket-work sweep, one job a minute by its bucket, and the
// pool dispatcher every transaction that may free a machine enqueues: quiet
// wakes, work over its limits, lost dispatch jobs recovered, work resumed on
// a machine that came back or moved off one that stayed away, and the dequeue.
const ticketSweep: TeamSweep = { kind: 'ticket_work_reconcile', intervalMs: 60_000,
  continueTarget: (target) => runTicketWorkSweep(prisma, { targetId: target.id, sourceVariant: target.sourceVariant }) }
subscribeControlTick(TICKET_WORK_SWEEP_TOPIC, () => runClaimedTeamSweep(dispatchRuntime, ticketSweep),
  { signal: abortSignal })

subscribe(
  COMMS_SYNC_INITIAL_TOPIC,
  async (job) => {
    const payload = CommsSyncInitialJobPayloadSchema.parse(job.payload)
    await executeCommsInitialSyncJob(commsSyncDeps, payload)
  },
  { signal: abortSignal },
)

const endpointSweep: TeamSweep = { kind: 'comms_endpoint_due', intervalMs: 60_000,
  continueTarget: (target) => sweepCommsEndpoints(
    prisma, { bucket: Math.floor(Date.now() / 60_000), limit: 1 }, target.id,
  ) }
subscribeControlTick(COMMS_ENDPOINT_SWEEP_TOPIC, () => runClaimedTeamSweep(dispatchRuntime, endpointSweep),
  { signal: abortSignal })

subscribe(
  COMMS_ENDPOINT_SYNC_TOPIC,
  async (job) => {
    await syncEnrolledCommsEndpoint({
      prisma,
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

const incrementalSweep: TeamSweep = { kind: 'comms_incremental_due', intervalMs: 60_000,
  continueTarget: async (target) => {
    const connection = await prisma.commsConnection.findUnique({
      where: { id: target.id }, select: { provider: true },
    })
    const polling = listIncrementalPollingConnectors().find((row) => row.provider === connection?.provider)
    if (!polling) return
    await executeCommsIncrementalSweepJob(commsSyncDeps, {
      provider: polling.provider, bucket: Math.floor(Date.now() / polling.intervalMs), limit: 1,
    }, target.id)
  } }
subscribeControlTick(COMMS_SYNC_INCREMENTAL_SWEEP_TOPIC, () => runClaimedTeamSweep(dispatchRuntime, incrementalSweep),
  { signal: abortSignal })

const subscriptionRenew: TeamSweep = { kind: 'comms_subscription_renew', intervalMs: 5 * 60_000,
  continueTarget: (target) => renewCommsSubscriptions(commsSyncDeps, {}, target.id) }
subscribeControlTick(COMMS_SUBSCRIPTIONS_RENEW_TOPIC, () => runClaimedTeamSweep(dispatchRuntime, subscriptionRenew),
  { signal: abortSignal })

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
const sweeps: TeamSweep[] = [boardRenew, ticketSweep, endpointSweep, incrementalSweep, subscriptionRenew]
const agentMailReadiness = resolveAgentMailReadiness(config.email)
if (agentMailReadiness.ready) {
  const agentEmailDeps: AgentEmailJobDeps = {
    config: agentMailReadiness.config,
    files: fileService,
    prisma,
    realtimeTransport,
    transport: bindServiceToWorkerClaims(createAgentMailTransport(agentMailReadiness.config), { network: true }),
  }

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

  const retentionSweep: TeamSweep = { kind: 'agent_email_retention', intervalMs: 60 * 60_000,
    continueTarget: (target) => processAgentEmailRetentionJob(agentEmailDeps, {}, target.id) }
  subscribeControlTick(AGENT_EMAIL_RETENTION_TOPIC, () => runClaimedTeamSweep(dispatchRuntime, retentionSweep),
    { signal: abortSignal })
  sweeps.push(retentionSweep)

} else {
  console.info('[worker.agent-email] disabled', { missing: agentMailReadiness.missing })
}

return { stop: startClaimedTeamSweeps(dispatchRuntime, sweeps, abortSignal) }
}
