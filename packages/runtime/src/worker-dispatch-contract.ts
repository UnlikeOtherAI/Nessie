import type { TeamAdmission } from './team-admission.js'

export type FreshClaimAuthority = Readonly<{
  runWithFreshClaimAuthority<T>(body: () => Promise<T>): Promise<T>
}>
export type WorkerSweepTarget = Readonly<{
  id: string
  organizationId: string
  teamId: string
  revision: string
  receiptId: string
  sourceVariant: string
}>
export type RunnerCapacity = Readonly<{
  id: string
  provider: 'docker' | 'gcloud'
  available: boolean
  modes: readonly string[]
  workerBootId: string
  local: boolean
}>
export interface WorkerDispatchRuntime {
  runTeamSweep(kind: string, handler: (target: WorkerSweepTarget, authority: FreshClaimAuthority) => Promise<void>):
    Promise<void>
  runControlTick(kind: string, handler: () => Promise<void>): Promise<void>
  registerOwnRunner(input: { provider: 'docker' | 'gcloud'; available: boolean; modes: readonly string[] }): Promise<void>
  heartbeatOwnRunner(): Promise<void>
  expireStaleRunner(): Promise<void>
  listCapacityForAdmittedExecution(input: { provider: 'docker' | 'gcloud'; instanceId?: string }):
    Promise<readonly RunnerCapacity[]>
  close(): Promise<void>
}
export type WorkerDispatchOptions = Readonly<{
  workerInstanceId: string
  authorizeClaim: (opaque: unknown) => Promise<TeamAdmission>
}>

/** Content-free cadences. The topic never supplies a principal, owner, or product payload. */
export const CONTROL_QUEUE_TOPICS = Object.freeze({
  'board-source.webhooks.renew': { kind: 'board_webhook_renew_due', intervalMs: 30_000 },
  'comms.subscriptions.renew': { kind: 'comms_subscription_renew', intervalMs: 300_000 },
  'comms.sync.incremental-sweep': { kind: 'comms_incremental_due', intervalMs: 60_000 },
  'comms.endpoint.sweep': { kind: 'comms_endpoint_due', intervalMs: 60_000 },
  'comms.meta.verify-sweep': { kind: 'comms_meta_verify_due', intervalMs: 900_000 },
  'ticket-work.sweep': { kind: 'ticket_work_reconcile', intervalMs: 60_000 },
  'agent-email.retention.sweep': { kind: 'agent_email_retention', intervalMs: 3_600_000 },
  'automatic-membership.provision': { kind: 'membership_reconciliation_resume', intervalMs: 60_000 },
  'automatic-membership.reconcile': { kind: 'membership_reconciliation_resume', intervalMs: 60_000 },
  'automatic-membership.revalidate': { kind: 'membership_domain_revalidate', intervalMs: 60_000 },
})
export type ControlQueueTopic = keyof typeof CONTROL_QUEUE_TOPICS

export const isControlQueueTopic = (topic: string): topic is ControlQueueTopic =>
  Object.hasOwn(CONTROL_QUEUE_TOPICS, topic)
