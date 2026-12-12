import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_IDS, WORKFLOW_TOOL_IDS } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { buildGcloudRunJobArgs } from '../src/control/execution.js'
import { executeWorkflowBuiltinTool } from '../src/run/tools.js'

const workflowActorContext = {
  actor: {
    actorId: '00000000-0000-0000-0000-000000000002',
    actorType: 'user',
  },
  tenant: {
    organizationId: '00000000-0000-0000-0000-000000000001',
    teamId: '00000000-0000-0000-0000-000000000003',
  },
  actionContext: {
    requestId: 'workflow-test',
  },
} as unknown as AuthorizedActionContext

const makeStateKey = (installationId: string, key: string): string =>
  `${installationId}:${key}`

test('workflow-only tools stay out of the agent builtin tool set', () => {
  assert.equal(BUILTIN_TOOL_IDS.has('state_get'), false)
  assert.equal(BUILTIN_TOOL_IDS.has('state_put'), false)
  assert.equal(BUILTIN_TOOL_IDS.has('change_detect'), false)
  assert.equal(WORKFLOW_TOOL_IDS.has('state_get'), true)
  assert.equal(WORKFLOW_TOOL_IDS.has('state_put'), true)
  assert.equal(WORKFLOW_TOOL_IDS.has('change_detect'), true)
})

test('gcloud run job action deploys current config before executing', () => {
  const { deployArgs, executeArgs } = buildGcloudRunJobArgs({
    env: {
      CHANNEL_ID: 'channel-123',
      RUN_MODE: 'workflow',
    },
    image: 'us-docker.pkg.dev/example/nessie/action:latest',
    jobName: 'nessie-action',
    maxRetries: '1',
    projectId: 'example-project',
    region: 'europe-west2',
    tasks: '2',
  })

  assert.deepEqual(deployArgs, [
    'run',
    'jobs',
    'deploy',
    'nessie-action',
    '--project',
    'example-project',
    '--region',
    'europe-west2',
    '--image',
    'us-docker.pkg.dev/example/nessie/action:latest',
    '--quiet',
    '--format=json',
    '--set-env-vars',
    'CHANNEL_ID=channel-123,RUN_MODE=workflow',
    '--tasks',
    '2',
    '--max-retries',
    '1',
  ])
  assert.deepEqual(executeArgs, [
    'run',
    'jobs',
    'execute',
    'nessie-action',
    '--project',
    'example-project',
    '--region',
    'europe-west2',
    '--wait',
    '--quiet',
    '--format=json',
  ])
})

test('executeWorkflowBuiltinTool persists workflow state and increments versions', async () => {
  const stateEntries = new Map<
    string,
    {
      createdAt: Date
      key: string
      updatedAt: Date
      value: unknown
      valueHash: string
      version: number
    }
  >()

  const prisma = {
    operationReceipt: {
      findUnique: async ({
        where,
      }: {
        where: {
          scopeKind_scopeId_operationKey: {
            scopeKind: string
            scopeId: string
            operationKey: string
          }
        }
      }) => {
        const entry = stateEntries.get(
          makeStateKey(
            where.scopeKind_scopeId_operationKey.scopeId,
            where.scopeKind_scopeId_operationKey.operationKey,
          ),
        )
        if (!entry) return null
        return {
          operationKey: entry.key,
          inputHash: entry.valueHash,
          updatedAt: entry.updatedAt,
          payload: { value: entry.value, version: entry.version, writerAttempt: null, workflowRunId: null, workflowStepRunId: null },
        }
      },
      upsert: async ({
        create,
        update,
        where,
      }: {
        create: {
          operationKey: string
          inputHash: string
          payload: { value: unknown; version: number }
        }
        update: {
          inputHash: string
          payload: { value: unknown; version: number }
        }
        where: {
          scopeKind_scopeId_operationKey: {
            scopeKind: string
            scopeId: string
            operationKey: string
          }
        }
      }) => {
        const entryKey = makeStateKey(
          where.scopeKind_scopeId_operationKey.scopeId,
          where.scopeKind_scopeId_operationKey.operationKey,
        )
        const existing = stateEntries.get(entryKey)
        if (existing) {
          const entry = {
            ...existing,
            updatedAt: new Date(),
            value: update.payload.value,
            valueHash: update.inputHash,
            version: update.payload.version,
          }
          stateEntries.set(entryKey, entry)
          return {
            operationKey: entry.key,
            inputHash: entry.valueHash,
            updatedAt: entry.updatedAt,
            payload: update.payload,
          }
        }

        const entry = {
          createdAt: new Date(),
          key: create.operationKey,
          updatedAt: new Date(),
          value: create.payload.value,
          valueHash: create.inputHash,
          version: create.payload.version,
        }
        stateEntries.set(entryKey, entry)
        return {
          operationKey: entry.key,
          inputHash: entry.valueHash,
          updatedAt: entry.updatedAt,
          payload: create.payload,
        }
      },
    },
  } as const

  const firstPut = await executeWorkflowBuiltinTool(
    'state_put',
    {
      key: 'cursor',
      value: {
        lastId: 'release-1',
      },
    },
    {
      actorContext: workflowActorContext,
      ledgerIdentity: null,
      organizationId: '00000000-0000-0000-0000-000000000001',
      prisma: prisma as never,
      workflowInstallationId: '00000000-0000-0000-0000-000000000010',
      workflowRunId: '00000000-0000-0000-0000-000000000011',
      workflowStepRunId: '00000000-0000-0000-0000-000000000012',
    },
  )
  assert.equal(firstPut.success, true)
  assert.equal(firstPut.output.version, 1)

  const secondPut = await executeWorkflowBuiltinTool(
    'state_put',
    {
      key: 'cursor',
      value: {
        lastId: 'release-2',
      },
    },
    {
      actorContext: workflowActorContext,
      ledgerIdentity: null,
      organizationId: '00000000-0000-0000-0000-000000000001',
      prisma: prisma as never,
      workflowInstallationId: '00000000-0000-0000-0000-000000000010',
      workflowRunId: '00000000-0000-0000-0000-000000000011',
      workflowStepRunId: '00000000-0000-0000-0000-000000000013',
    },
  )
  assert.equal(secondPut.success, true)
  assert.equal(secondPut.output.version, 2)
  assert.deepEqual(secondPut.output.value, {
    lastId: 'release-2',
  })

  const loaded = await executeWorkflowBuiltinTool(
    'state_get',
    {
      key: 'cursor',
    },
    {
      actorContext: workflowActorContext,
      ledgerIdentity: null,
      organizationId: '00000000-0000-0000-0000-000000000001',
      prisma: prisma as never,
      workflowInstallationId: '00000000-0000-0000-0000-000000000010',
      workflowRunId: '00000000-0000-0000-0000-000000000011',
      workflowStepRunId: '00000000-0000-0000-0000-000000000014',
    },
  )
  assert.equal(loaded.success, true)
  assert.equal(loaded.output.found, true)
  assert.equal(loaded.output.version, 2)
  assert.deepEqual(loaded.output.value, {
    lastId: 'release-2',
  })
})

test('executeWorkflowBuiltinTool returns workflow failure when web_fetch hits SSRF guard', async () => {
  const prisma = {} as const

  const result = await executeWorkflowBuiltinTool(
    'web_fetch',
    {
      url: 'http://localhost/whatever',
    },
    {
      actorContext: workflowActorContext,
      ledgerIdentity: null,
      organizationId: '00000000-0000-0000-0000-000000000001',
      prisma: prisma as never,
      workflowInstallationId: '00000000-0000-0000-0000-000000000030',
      workflowRunId: '00000000-0000-0000-0000-000000000031',
      workflowStepRunId: '00000000-0000-0000-0000-000000000032',
    },
  )

  assert.equal(result.success, false)
  assert.match(
    String((result.output as { error?: unknown }).error ?? ''),
    /private or local (?:network|web)/i,
  )
})

test('executeWorkflowBuiltinTool detects changes against stored workflow state', async () => {
  const stateEntries = new Map<
    string,
    {
      createdAt: Date
      key: string
      updatedAt: Date
      value: unknown
      valueHash: string
      version: number
    }
  >()
  const entryKey = makeStateKey(
    '00000000-0000-0000-0000-000000000020',
    'fingerprint',
  )
  stateEntries.set(entryKey, {
    createdAt: new Date('2026-04-15T00:00:00.000Z'),
    key: 'fingerprint',
    updatedAt: new Date('2026-04-15T00:00:00.000Z'),
    value: {
      hash: 'abc',
    },
    valueHash: 'stored-hash',
    version: 3,
  })

  const prisma = {
    operationReceipt: {
      findUnique: async () => {
        const entry = stateEntries.get(entryKey)
        if (!entry) return null
        return {
          operationKey: entry.key,
          inputHash: entry.valueHash,
          updatedAt: entry.updatedAt,
          payload: { value: entry.value, version: entry.version, writerAttempt: null, workflowRunId: null, workflowStepRunId: null },
        }
      },
    },
  } as const

  const result = await executeWorkflowBuiltinTool(
    'change_detect',
    {
      key: 'fingerprint',
      value: {
        hash: 'xyz',
      },
    },
    {
      actorContext: workflowActorContext,
      ledgerIdentity: null,
      organizationId: '00000000-0000-0000-0000-000000000001',
      prisma: prisma as never,
      workflowInstallationId: '00000000-0000-0000-0000-000000000020',
      workflowRunId: '00000000-0000-0000-0000-000000000021',
      workflowStepRunId: '00000000-0000-0000-0000-000000000022',
    },
  )

  assert.equal(result.success, true)
  assert.equal(result.output.changed, true)
  assert.equal(result.output.changeType, 'updated')
  assert.deepEqual(result.output.previousValue, {
    hash: 'abc',
  })
  assert.deepEqual(result.output.currentValue, {
    hash: 'xyz',
  })
})
