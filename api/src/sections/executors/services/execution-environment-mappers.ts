import type { Prisma } from '@prisma/client'
import { parseAgentId, parseChannelId, parseOrganizationId, parseRunId } from '@nessie/schemas'

import { parseOptional } from '../../../platform/contracts.js'
import type {
  ExecutionEnvironmentInstanceRecord,
  ExecutionEnvironmentTemplateRecord,
  ExecutionLeaseRecord,
  ExecutionRunnerRecord,
  ExecutionUsageLedgerRecord,
} from '../contracts/execution.js'

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

export const mapExecutionEnvironmentTemplate = (template: {
  channelId: string | null
  createdAt: Date
  createdByActorId: string
  createdByActorType: string
  description: string | null
  enabled: boolean
  id: string
  image: string | null
  launchConfig: unknown
  mode: 'container' | 'function' | 'vm'
  name: string
  organizationId: string
  pricingConfig: unknown
  projectId: string | null
  provider: 'docker' | 'gcloud'
  teamId: string | null
  updatedAt: Date
}): ExecutionEnvironmentTemplateRecord => ({
  id: template.id,
  organizationId: parseOrganizationId(template.organizationId),
  projectId: template.projectId ?? undefined,
  teamId: template.teamId ?? undefined,
  channelId: parseOptional(template.channelId, parseChannelId),
  name: template.name,
  description: template.description ?? undefined,
  provider: template.provider,
  mode: template.mode,
  image: template.image ?? undefined,
  launchConfig: asObject(template.launchConfig),
  pricingConfig: asObject(template.pricingConfig),
  enabled: template.enabled,
  createdByActorType: template.createdByActorType,
  createdByActorId: template.createdByActorId,
  createdAt: template.createdAt.toISOString(),
  updatedAt: template.updatedAt.toISOString(),
})

export const mapExecutionEnvironmentInstance = (instance: {
  agentId: string | null
  channelId: string | null
  createdAt: Date
  errorMessage: string | null
  id: string
  lastHeartbeatAt: Date | null
  launchConfig: unknown
  launchedByActorId: string
  launchedByActorType: string
  metadata: unknown
  organizationId: string
  projectId: string | null
  providerInstanceRef: string | null
  readyAt: Date | null
  runId: string | null
  startedAt: Date | null
  status: 'failed' | 'pending' | 'provisioning' | 'ready' | 'terminated'
  teamId: string | null
  templateId: string
  terminatedAt: Date | null
  updatedAt: Date
  workflowRunId: string | null
  workflowStepRunId: string | null
}): ExecutionEnvironmentInstanceRecord => ({
  id: instance.id,
  templateId: instance.templateId,
  organizationId: parseOrganizationId(instance.organizationId),
  projectId: instance.projectId ?? undefined,
  teamId: instance.teamId ?? undefined,
  channelId: parseOptional(instance.channelId, parseChannelId),
  workflowRunId: instance.workflowRunId ?? undefined,
  workflowStepRunId: instance.workflowStepRunId ?? undefined,
  runId: parseOptional(instance.runId, parseRunId),
  agentId: parseOptional(instance.agentId, parseAgentId),
  status: instance.status,
  launchedByActorType: instance.launchedByActorType,
  launchedByActorId: instance.launchedByActorId,
  providerInstanceRef: instance.providerInstanceRef ?? undefined,
  launchConfig: asObject(instance.launchConfig),
  metadata: asObject(instance.metadata),
  errorMessage: instance.errorMessage ?? undefined,
  startedAt: instance.startedAt?.toISOString(),
  readyAt: instance.readyAt?.toISOString(),
  terminatedAt: instance.terminatedAt?.toISOString(),
  lastHeartbeatAt: instance.lastHeartbeatAt?.toISOString(),
  createdAt: instance.createdAt.toISOString(),
  updatedAt: instance.updatedAt.toISOString(),
})

export const mapExecutionRunner = (runner: {
  capabilities: unknown
  createdAt: Date
  heartbeatAt: Date | null
  id: string
  label: string
  metadata: unknown
  organizationId: string | null
  provider: 'docker' | 'gcloud'
  status: 'active' | 'draining' | 'offline'
  updatedAt: Date
}): ExecutionRunnerRecord => ({
  id: runner.id,
  organizationId: runner.organizationId
    ? parseOrganizationId(runner.organizationId)
    : undefined,
  provider: runner.provider,
  label: runner.label,
  capabilities: asObject(runner.capabilities),
  status: runner.status,
  heartbeatAt: runner.heartbeatAt?.toISOString(),
  metadata: asObject(runner.metadata),
  createdAt: runner.createdAt.toISOString(),
  updatedAt: runner.updatedAt.toISOString(),
})

export const mapExecutionLease = (lease: {
  acknowledgedAt: Date | null
  completedAt: Date | null
  createdAt: Date
  expiresAt: Date
  id: string
  instanceId: string
  leaseToken: string
  runnerId: string
  status: 'acknowledged' | 'completed' | 'expired' | 'issued' | 'revoked'
  updatedAt: Date
}): ExecutionLeaseRecord => ({
  id: lease.id,
  instanceId: lease.instanceId,
  runnerId: lease.runnerId,
  status: lease.status,
  leaseToken: lease.leaseToken,
  expiresAt: lease.expiresAt.toISOString(),
  acknowledgedAt: lease.acknowledgedAt?.toISOString(),
  completedAt: lease.completedAt?.toISOString(),
  createdAt: lease.createdAt.toISOString(),
  updatedAt: lease.updatedAt.toISOString(),
})

export const mapExecutionUsageLedger = (entry: {
  actorId: string
  actorType: string
  agentId: string | null
  channelId: string | null
  costAmount: Prisma.Decimal | null
  currency: string | null
  id: string
  instanceId: string
  metadata: unknown
  meterType: string
  organizationId: string
  projectId: string | null
  quantity: Prisma.Decimal
  recordedAt: Date
  runId: string | null
  teamId: string | null
  templateId: string
  unitPrice: Prisma.Decimal | null
  workflowRunId: string | null
  workflowStepRunId: string | null
}): ExecutionUsageLedgerRecord => ({
  id: entry.id,
  instanceId: entry.instanceId,
  templateId: entry.templateId,
  organizationId: parseOrganizationId(entry.organizationId),
  projectId: entry.projectId ?? undefined,
  teamId: entry.teamId ?? undefined,
  channelId: parseOptional(entry.channelId, parseChannelId),
  workflowRunId: entry.workflowRunId ?? undefined,
  workflowStepRunId: entry.workflowStepRunId ?? undefined,
  runId: parseOptional(entry.runId, parseRunId),
  agentId: parseOptional(entry.agentId, parseAgentId),
  actorType: entry.actorType,
  actorId: entry.actorId,
  meterType: entry.meterType,
  quantity: entry.quantity.toNumber(),
  unitPrice: entry.unitPrice?.toNumber() ?? undefined,
  costAmount: entry.costAmount?.toNumber() ?? undefined,
  currency: entry.currency ?? undefined,
  metadata: asObject(entry.metadata),
  recordedAt: entry.recordedAt.toISOString(),
})
