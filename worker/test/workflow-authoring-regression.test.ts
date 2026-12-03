import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  updateWorkflowTemplateForActor,
  WorkflowTemplateVersionConflictError,
} from '@nessie/team-admin'

import {
  runWorkflowRunStatusTool,
  runWorkflowRunTool,
} from '../src/run/pa-tools/workflow-authoring.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

const organizationId = randomUUID()
const delegatedUserId = randomUUID()
const delegatedAgentId = randomUUID()
const workflowInstallationId = randomUUID()
const workflowRunId = randomUUID()
const channelId = randomUUID()
const teamId = randomUUID()
const threadId = randomUUID()
const messageId = randomUUID()

const createDelegatedContext = (input: {
  active?: boolean
  activeRuns?: number
  installationVisible?: boolean
  parentVisible?: boolean
  /** A schedule the assistant fires for its owner: the agent is the actor and nobody is there. */
  scheduled?: boolean
} = {}) => {
  const active = input.active ?? true
  const activeRuns = input.activeRuns ?? 0
  const installationVisible = input.installationVisible ?? true
  const parentRunId = randomUUID()
  const writes: { auditActorId?: string; runActorId?: string; parentRunId?: string } = {}
  const prisma = {
    run: { findFirst: async ({ where }: { where: { id: string } }) =>
      where.id === parentRunId && input.parentVisible !== false ? { id: parentRunId } : null },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: {
      findUnique: async () => ({ deactivatedAt: null, role: 'member' }),
    },
    workflowInstallation: {
      findFirst: async ({ where }: { where: { active?: boolean } }) => {
        if (!installationVisible || (where.active && !active)) return null
        return {
          channelId,
          concurrency: { limit: 1, onOverlap: 'skip' },
          id: workflowInstallationId,
          organizationId,
        }
      },
      findUnique: async () => ({
        id: workflowInstallationId,
        pinnedGraphJson: { steps: [] },
        workflowTemplate: { graphJson: { steps: [] } },
      }),
    },
    workflowRun: {
      count: async () => activeRuns,
      create: async ({ data }: { data: { startedByActorId: string; parentRunId?: string } }) => {
        writes.runActorId = data.startedByActorId
        writes.parentRunId = data.parentRunId
        return { id: workflowRunId, status: 'pending' }
      },
      findFirst: async () => ({
        id: workflowRunId,
        installationId: workflowInstallationId,
        status: 'running',
      }),
    },
    workflowStepRun: {
      findMany: async () => [{
        errorMessage: 'credential=secret-value',
        status: 'running',
        stepKey: 'read',
        title: 'Read state',
      }],
    },
    channel: {
      findFirst: async () => ({ id: channelId, members: [{ id: randomUUID() }], visibility: 'protected' }),
    },
    thread: { findFirst: async () => ({ channelId }) },
    message: { findFirst: async () => ({ threadId }) },
    auditLog: {
      create: async ({ data }: { data: { actorId: string } }) => {
        writes.auditActorId = data.actorId
        return data
      },
      findFirst: async () => null,
    },
    $executeRaw: async () => 0,
    $transaction: async <T>(work: (tx: unknown) => Promise<T>) => work(prisma),
  }

  return {
    context: {
      actorContext: {
        actionContext: { effectiveUserId: delegatedUserId },
        actor: input.scheduled
          ? { actorId: delegatedAgentId, actorType: 'agent', roles: [] }
          : { actorId: delegatedUserId, actorType: 'user', roles: ['member'] },
        tenant: { organizationId, teamId },
      },
      agentId: delegatedAgentId,
      // The Personal Assistant acting for its owner — the one delegate that
      // reaches workflow_run off the project-operator arm, and only on its
      // owner's own live turn.
      agentKind: 'personal_assistant',
      channel: { id: channelId, organizationId, owningTeamId: teamId },
      prisma,
      run: { id: parentRunId, interactive: !input.scheduled, messageId, threadId },
    } as unknown as BuiltinToolRuntimeContext,
    writes,
  }
}

test('a delegated member starts and reads a workflow as the effective user without error disclosure', async () => {
  const { context, writes } = createDelegatedContext()

  await runWorkflowRunTool(context, { workflowInstallationId })
  const status = await runWorkflowRunStatusTool(context, { workflowRunId })

  assert.equal(writes.runActorId, delegatedUserId)
  assert.equal(writes.parentRunId, context.run.id)
  assert.equal(writes.auditActorId, delegatedUserId)
  assert.match(status.outputPreview, /Read state: running/)
  assert.doesNotMatch(status.outputPreview, /secret-value/)
})

test('a schedule the assistant fires for its owner starts no workflow as them', async () => {
  const { context, writes } = createDelegatedContext({ scheduled: true })
  await assert.rejects(
    () => runWorkflowRunTool(context, { workflowInstallationId }),
    /works only on their own turn/,
  )
  assert.equal(writes.runActorId, undefined)
})

test('workflow run tool rejects inactive, inaccessible, and overlap-skipped installations', async () => {
  await assert.rejects(
    () => runWorkflowRunTool(createDelegatedContext({ active: false }).context, { workflowInstallationId }),
    /not active/,
  )
  await assert.rejects(
    () => runWorkflowRunTool(createDelegatedContext({ installationVisible: false }).context, { workflowInstallationId }),
    /not found/,
  )
  await assert.rejects(
    () => runWorkflowRunTool(createDelegatedContext({ activeRuns: 1 }).context, { workflowInstallationId }),
    /overlap policy is at capacity/,
  )
})

test('a missing parent refuses the workflow before run creation or audit', async () => {
  const { context, writes } = createDelegatedContext({ parentVisible: false })
  await assert.rejects(() => runWorkflowRunTool(context, { workflowInstallationId }), /Parent run not found/)
  assert.deepEqual(writes, {})
})

test('template updates use the expected version in their atomic mutation', async () => {
  const workflowTemplateId = randomUUID()
  let version = 1
  let updateWhere: { version?: number } | undefined
  const prisma = {
    executionEnvironmentTemplate: { count: async () => 0 },
    workflowTemplate: {
      findFirst: async ({ select }: { select?: { version: true } }) =>
        select ? { version } : { id: workflowTemplateId, name: 'Versioned', version },
      updateMany: async ({ where }: { where: { version?: number } }) => {
        updateWhere = where
        if (where.version !== version) return { count: 0 }
        version += 1
        return { count: 1 }
      },
    },
    $transaction: async <T>(work: (tx: unknown) => Promise<T>) => work(prisma),
  }
  const actorContext = {
    actionContext: {},
    actor: { actorId: delegatedUserId, actorType: 'user' as const, roles: ['owner'] },
    tenant: { organizationId },
  }
  const input = {
    graph: { steps: [{ id: 'read', input: { toolName: 'state_get' }, type: 'tool_call' }] },
    name: 'Versioned',
  }

  const updated = await updateWorkflowTemplateForActor(
    prisma as never,
    actorContext,
    workflowTemplateId,
    input,
    1,
  )
  assert.equal(updateWhere?.version, 1)
  assert.equal(updated?.version, 2)

  await assert.rejects(
    () => updateWorkflowTemplateForActor(prisma as never, actorContext, workflowTemplateId, input, 1),
    WorkflowTemplateVersionConflictError,
  )
})
