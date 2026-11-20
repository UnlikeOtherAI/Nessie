/** The designer retains the last redacted test output per installation. */
import { workflowInstallationInTeamWhere } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import {
  WORKFLOW_JMESPATH_OUTPUT_MAX_BYTES,
  collectWorkflowTaintedRefs,
  redactWorkflowSecretValues,
} from '@nessie/team-admin'

import { toInputJson } from '../db/prisma-json.js'

export const WORKFLOW_STEP_SAMPLES_MAX_BYTES = WORKFLOW_JMESPATH_OUTPUT_MAX_BYTES
export const WORKFLOW_STEP_SAMPLES_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

export class WorkflowStepSamplesError extends Error {
  readonly code: 'INSTALLATION_NOT_FOUND' | 'TEMPLATE_NOT_FOUND'

  constructor(code: WorkflowStepSamplesError['code']) {
    super(`WORKFLOW_STEP_SAMPLES_${code}`)
    this.code = code
  }
}

export type WorkflowStepSamplesStore = {
  /** The template version whose run produced these samples. */
  templateVersion: number
  /** §5 provenance: the installation and run the samples came from. */
  workflowInstallationId: string
  workflowRunId: string
  capturedAt: string
  /** Step id → that step's redacted output. */
  steps: Record<string, unknown>
}

const byteLength = (value: string): number => Buffer.byteLength(value, 'utf8')

const parseWorkflowStepSamples = (
  value: unknown, teamId: string, installationId: string,
): WorkflowStepSamplesStore | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const record = value as Record<string, unknown>
  const steps = record['steps']
  if (
    typeof record['templateVersion'] !== 'number' ||
    record['teamId'] !== teamId ||
    record['workflowInstallationId'] !== installationId ||
    typeof record['workflowRunId'] !== 'string' ||
    typeof record['capturedAt'] !== 'string' ||
    !steps ||
    typeof steps !== 'object' ||
    Array.isArray(steps)
  ) {
    return null
  }
  // Retention: a stale store reads as absent. Pruning happens on the next
  // write; nothing here mutates during a read.
  const capturedAt = Date.parse(record['capturedAt'])
  if (!Number.isFinite(capturedAt) || Date.now() - capturedAt > WORKFLOW_STEP_SAMPLES_RETENTION_MS) {
    return null
  }
  return {
    templateVersion: record['templateVersion'],
    workflowInstallationId: installationId,
    workflowRunId: record['workflowRunId'],
    capturedAt: record['capturedAt'],
    steps: steps as Record<string, unknown>,
  }
}

export const getWorkflowTemplateStepSamples = async (
  prisma: PrismaClient,
  organizationId: string,
  teamId: string,
  workflowTemplateId: string,
): Promise<WorkflowStepSamplesStore | null> => {
  const installation = await prisma.workflowInstallation.findFirst({
    where: {
      workflowTemplateId, organizationId, ...workflowInstallationInTeamWhere(teamId),
      samplesCapturedAt: { gte: new Date(Date.now() - WORKFLOW_STEP_SAMPLES_RETENTION_MS) },
    },
    orderBy: [{ samplesCapturedAt: 'desc' }, { id: 'asc' }],
    select: { id: true, stepSamples: true, resolvedBindings: true },
  })
  if (!installation) return null
  const parsed = parseWorkflowStepSamples(installation.stepSamples, teamId, installation.id)
  if (!parsed) return null
  const run = await prisma.workflowRun.findFirst({
    where: { id: parsed.workflowRunId, organizationId, installationId: installation.id, status: 'completed',
      installation: { workflowTemplateId, ...workflowInstallationInTeamWhere(teamId) } },
    select: { id: true },
  })
  if (!run) return null
  return {
    ...parsed,
    steps: redactWorkflowSecretValues(
      parsed.steps,
      collectWorkflowTaintedRefs([installation.resolvedBindings, parsed.steps]),
    ) as Record<string, unknown>,
  }
}

export type RecordWorkflowStepSamplesResult =
  | 'recorded'
  // Over the quota: the convenience is lost, the run is not.
  | 'quota_exceeded'

/**
 * Persist the last successful designer test run's per-step output. Only
 * completed steps contribute; the whole store must fit the quota. Redaction
 * uses the installation's taint set, so the boundary is the same one the
 * executor enforced while producing the outputs.
 */
export const recordWorkflowStepSamples = async (
  prisma: PrismaClient,
  organizationId: string,
  teamId: string,
  input: {
    stepOutputs: Record<string, unknown>
    workflowInstallationId: string
    workflowRunId: string
    workflowTemplateId: string
  },
): Promise<RecordWorkflowStepSamplesResult> => {
  const scope = {
    id: input.workflowInstallationId,
    organizationId,
    workflowTemplateId: input.workflowTemplateId,
    ...workflowInstallationInTeamWhere(teamId),
    runs: { some: { id: input.workflowRunId, organizationId, status: 'completed' as const } },
  }
  const installation = await prisma.workflowInstallation.findFirst({
    where: scope,
    select: { resolvedBindings: true, workflowTemplateVersion: true },
  })
  if (!installation) throw new WorkflowStepSamplesError('INSTALLATION_NOT_FOUND')

  const taintedRefs = collectWorkflowTaintedRefs(installation.resolvedBindings)
  const store: WorkflowStepSamplesStore & { teamId: string } = {
    teamId,
    templateVersion: installation.workflowTemplateVersion,
    workflowInstallationId: input.workflowInstallationId,
    workflowRunId: input.workflowRunId,
    capturedAt: new Date().toISOString(),
    steps: redactWorkflowSecretValues(
      input.stepOutputs,
      taintedRefs,
    ) as Record<string, unknown>,
  }

  let serialized: string
  try {
    serialized = JSON.stringify(store)
  } catch {
    return 'quota_exceeded'
  }
  if (byteLength(serialized) > WORKFLOW_STEP_SAMPLES_MAX_BYTES) {
    return 'quota_exceeded'
  }

  const updated = await prisma.workflowInstallation.updateMany({
    where: scope,
    data: { stepSamples: toInputJson(store), samplesCapturedAt: new Date(store.capturedAt) },
  })
  if (updated.count === 0) {
    throw new WorkflowStepSamplesError('INSTALLATION_NOT_FOUND')
  }
  return 'recorded'
}
