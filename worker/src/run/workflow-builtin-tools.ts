import { Prisma, type PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import {
  attributionFromActorContext,
  UrlSafetyError,
  WORKFLOW_TOOL_IDS,
  type LedgerIdentityService,
} from '@nessie/runtime'
import {
  parseOrganizationId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { createWorkflowChannelMessage } from '../control/workflow-message-send.js'
import { collectWebFetchResult, collectWebSearchResults, coercePositiveInteger } from './content-tools.js'
import { HttpFetchError } from './builtin-handlers/index.js'
import { hashJsonValue, summarizeToolInput } from './tool-util.js'

type WorkflowToolExecutionResult = {
  inputSummary: string
  output: Record<string, unknown>
  summary: string
  success: boolean
}

export type WorkflowBuiltinToolRuntimeContext = {
  actorContext: AuthorizedActionContext
  ledgerIdentity: LedgerIdentityService | null
  organizationId: string
  prisma: PrismaClient
  workflowInstallationId: string
  workflowRunId: string
  workflowStepRunId: string
  // W15: message_send's default target is the installation's channel.
  installationChannelId?: string | null
  // W18: the run's executor dispatch attempt — scopes a state_put writer so a
  // retried step's repeat write is a conflict, while the crashed attempt's
  // repeat is an idempotent no-op.
  workflowRunAttempt?: number
}

const workflowToolFailure = (
  inputSummary: string,
  message: string,
): WorkflowToolExecutionResult => ({
  inputSummary,
  output: {
    error: message,
  },
  summary: message,
  success: false,
})

type WorkflowStatePayload = {
  value: Prisma.JsonValue
  version: number
  writerAttempt: number | null
  workflowRunId: string | null
  workflowStepRunId: string | null
}

const parseWorkflowStatePayload = (payload: Prisma.JsonValue | null | undefined): WorkflowStatePayload => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { value: null, version: 0, writerAttempt: null, workflowRunId: null, workflowStepRunId: null }
  }
  const obj = payload as Record<string, unknown>
  return {
    value: (obj.value ?? null) as Prisma.JsonValue,
    version: typeof obj.version === 'number' && Number.isInteger(obj.version) ? obj.version : 0,
    writerAttempt: typeof obj.writerAttempt === 'number' && Number.isInteger(obj.writerAttempt) ? obj.writerAttempt : null,
    workflowRunId: typeof obj.workflowRunId === 'string' ? obj.workflowRunId : null,
    workflowStepRunId: typeof obj.workflowStepRunId === 'string' ? obj.workflowStepRunId : null,
  }
}

const workflowStateKey = (workflowInstallationId: string, key: string) => ({
  scopeKind_scopeId_operationKey: {
    scopeKind: OPERATION_RECEIPT_SCOPE.WORKFLOW_STATE_ENTRY,
    scopeId: workflowInstallationId,
    operationKey: key,
  },
})

export const executeWorkflowBuiltinTool = async (
  toolName: string,
  args: Record<string, unknown>,
  context: WorkflowBuiltinToolRuntimeContext,
): Promise<WorkflowToolExecutionResult> => {
  const inputSummary = summarizeToolInput(args)

  if (!WORKFLOW_TOOL_IDS.has(toolName)) {
    return workflowToolFailure(inputSummary, `Unsupported workflow tool: ${toolName}`)
  }

  switch (toolName) {
    case 'web_search': {
      const query = typeof args.query === 'string' ? args.query.trim() : ''
      if (!query) {
        return workflowToolFailure(inputSummary, 'Workflow web_search requires query.')
      }

      const actionAgentId = context.actorContext.actionContext.agentId
      const actorAgentId =
        context.actorContext.actor.actorType === 'agent'
          ? context.actorContext.actor.actorId
          : undefined
      const attributedAgentId = actionAgentId ?? actorAgentId
      const count = coercePositiveInteger(args.count)
      // `present` is deliberately not honoured here: a workflow step runs
      // outside any conversation, so there is no thread to post a card into.
      // A workflow that should show results sends them with `message_send`.
      const result = await collectWebSearchResults(
        query,
        coercePositiveInteger(args.page),
        {
          attribution: attributionFromActorContext(context.actorContext, {
            agentId: attributedAgentId,
            agentKind: attributedAgentId ? 'shared' : 'system',
            runId: context.workflowRunId,
            systemComponent: 'workflow.web-search',
          }),
          ...(count === undefined ? {} : { count }),
          ledgerIdentity: context.ledgerIdentity,
          toolCallId: context.workflowStepRunId,
        },
      )
      return {
        inputSummary,
        output: {
          query: result.query,
          page: result.page,
          answer: result.answer,
          results: result.results,
          text: result.text,
        },
        summary: `Web search completed for "${result.query}".`,
        success: true,
      }
    }
    case 'web_fetch': {
      const url = typeof args.url === 'string' ? args.url.trim() : ''
      if (!url) {
        return workflowToolFailure(inputSummary, 'Workflow web_fetch requires url.')
      }

      let result: Awaited<ReturnType<typeof collectWebFetchResult>>
      try {
        result = await collectWebFetchResult(url)
      } catch (error) {
        if (error instanceof HttpFetchError || error instanceof UrlSafetyError) {
          return workflowToolFailure(inputSummary, error.message)
        }
        throw error
      }
      return {
        inputSummary,
        output: {
          content: result.content,
          contentHash: result.contentHash,
          contentType: result.contentType,
          requestedUrl: result.requestedUrl,
          status: result.status,
          fetchedAt: result.fetchedAt,
          responseTruncated: result.responseTruncated,
          contentTruncated: result.content.length < result.text.length,
          text: result.text,
          truncated: result.truncated,
          url: result.url,
        },
        summary: `Fetched ${result.url}.`,
        success: true,
      }
    }
    case 'state_get': {
      const key = typeof args.key === 'string' ? args.key.trim() : ''
      if (!key) {
        return workflowToolFailure(inputSummary, 'Workflow state_get requires key.')
      }

      const entry = await context.prisma.operationReceipt.findUnique({
        where: workflowStateKey(context.workflowInstallationId, key),
        select: {
          updatedAt: true,
          inputHash: true,
          payload: true,
        },
      })
      const parsed = entry ? parseWorkflowStatePayload(entry.payload) : null

      const fallbackValue = Object.prototype.hasOwnProperty.call(args, 'defaultValue')
        ? (args.defaultValue ?? null)
        : null

      return {
        inputSummary,
        output: {
          found: entry !== null,
          key,
          updatedAt: entry?.updatedAt.toISOString() ?? null,
          value: parsed ? parsed.value : fallbackValue,
          valueHash: entry?.inputHash ?? null,
          version: parsed?.version ?? 0,
        },
        summary: entry ? `Loaded state "${key}".` : `No state found for "${key}".`,
        success: true,
      }
    }
    case 'state_put': {
      const key = typeof args.key === 'string' ? args.key.trim() : ''
      if (!key) {
        return workflowToolFailure(inputSummary, 'Workflow state_put requires key.')
      }
      if (!Object.prototype.hasOwnProperty.call(args, 'value')) {
        return workflowToolFailure(inputSummary, 'Workflow state_put requires value.')
      }

      const value = args.value ?? null
      const valueHash = hashJsonValue(value)
      // W18 CAS: `expectedVersion` is the version state_get/change_detect
      // returned. A mismatch fails the write; a repeat write from the same
      // writer (stepRun + run attempt) with the same value hash is a no-op
      // success, so a crash between the write and the step-finish never
      // wedges the retry on a permanently stale expectedVersion.
      const hasExpectedVersion = Object.prototype.hasOwnProperty.call(args, 'expectedVersion')
      const expectedVersion =
        typeof args.expectedVersion === 'number' && Number.isInteger(args.expectedVersion)
          ? args.expectedVersion
          : undefined
      if (hasExpectedVersion && expectedVersion === undefined) {
        return workflowToolFailure(
          inputSummary,
          'Workflow state_put expectedVersion must be an integer.',
        )
      }

      const existing = await context.prisma.operationReceipt.findUnique({
        where: workflowStateKey(context.workflowInstallationId, key),
        select: {
          updatedAt: true,
          inputHash: true,
          payload: true,
        },
      })
      const existingState = existing ? parseWorkflowStatePayload(existing.payload) : null

      if (hasExpectedVersion) {
        const currentVersion = existingState?.version ?? 0
        const sameWriter =
          existing !== null &&
          existingState !== null &&
          existingState.workflowStepRunId === context.workflowStepRunId &&
          existingState.writerAttempt === (context.workflowRunAttempt ?? null) &&
          existingState.version === expectedVersion
        // The hash condition matters: a same-writer repeat carrying the SAME
        // value is the crash-between-write-and-finish replay (no-op success),
        // while the same writer carrying DIFFERENT data is a real conflict —
        // never silently swallowed.
        const sameWriterRepeat = sameWriter && existing?.inputHash === valueHash
        if (!sameWriterRepeat && (sameWriter || currentVersion !== expectedVersion)) {
          return workflowToolFailure(
            inputSummary,
            `Workflow state_put conflict for "${key}": expected version ${expectedVersion}, found ${currentVersion}. Re-read the state and retry.`,
          )
        }
        if (sameWriterRepeat && existingState) {
          return {
            inputSummary,
            output: {
              idempotent: true,
              key,
              updatedAt: existing.updatedAt.toISOString(),
              value: existingState.value,
              valueHash: existing.inputHash,
              version: existingState.version,
            },
            summary: `State "${key}" already written by this attempt.`,
            success: true,
          }
        }
      }

      const nextVersion = (existingState?.version ?? 0) + 1
      const nextPayload = {
        value: value as Prisma.InputJsonValue,
        version: nextVersion,
        workflowRunId: context.workflowRunId,
        workflowStepRunId: context.workflowStepRunId,
        writerAttempt: context.workflowRunAttempt ?? null,
      } satisfies Prisma.InputJsonObject

      const entry = await context.prisma.operationReceipt.upsert({
        where: workflowStateKey(context.workflowInstallationId, key),
        create: {
          scopeKind: OPERATION_RECEIPT_SCOPE.WORKFLOW_STATE_ENTRY,
          scopeId: context.workflowInstallationId,
          operationKey: key,
          organizationId: parseOrganizationId(context.organizationId),
          inputHash: valueHash,
          payload: nextPayload,
        },
        update: {
          organizationId: parseOrganizationId(context.organizationId),
          inputHash: valueHash,
          payload: nextPayload,
        },
        select: {
          updatedAt: true,
          inputHash: true,
          operationKey: true,
          payload: true,
        },
      })
      const savedState = parseWorkflowStatePayload(entry.payload)

      return {
        inputSummary,
        output: {
          key: entry.operationKey,
          updatedAt: entry.updatedAt.toISOString(),
          value: savedState.value,
          valueHash: entry.inputHash,
          version: savedState.version,
        },
        summary: `Stored state "${entry.operationKey}".`,
        success: true,
      }
    }
    case 'message_send': {
      const body = typeof args.body === 'string' ? args.body : ''
      if (!body.trim()) {
        return workflowToolFailure(inputSummary, 'Workflow message_send requires body.')
      }

      try {
        // W15: validate + post through the single message-create seam INSIDE
        // one transaction (the W28 lesson). The body reached the tool
        // arguments through the redacted binding resolver, so no tainted ref
        // can be in it.
        const posted = await context.prisma.$transaction((tx) =>
          createWorkflowChannelMessage(tx, {
            actorContext: context.actorContext,
            body,
            channelId: typeof args.channelId === 'string' ? args.channelId : undefined,
            installationChannelId: context.installationChannelId,
            threadId: typeof args.threadId === 'string' ? args.threadId : undefined,
            workflowInstallationId: context.workflowInstallationId,
            workflowRunId: context.workflowRunId,
            workflowStepRunId: context.workflowStepRunId,
          }),
        )
        return {
          inputSummary,
          output: {
            channelId: posted.channelId,
            messageId: posted.messageId,
            threadId: posted.threadId,
          },
          summary: `Posted message to channel ${posted.channelId}.`,
          success: true,
        }
      } catch (error) {
        return workflowToolFailure(
          inputSummary,
          error instanceof Error ? error.message : 'Workflow message_send failed.',
        )
      }
    }
    case 'change_detect': {
      const key = typeof args.key === 'string' ? args.key.trim() : ''
      if (!key) {
        return workflowToolFailure(inputSummary, 'Workflow change_detect requires key.')
      }
      if (!Object.prototype.hasOwnProperty.call(args, 'value')) {
        return workflowToolFailure(inputSummary, 'Workflow change_detect requires value.')
      }

      const currentValue = args.value ?? null
      const currentHash = hashJsonValue(currentValue)
      const entry = await context.prisma.operationReceipt.findUnique({
        where: workflowStateKey(context.workflowInstallationId, key),
        select: {
          updatedAt: true,
          inputHash: true,
          payload: true,
        },
      })
      const parsed = entry ? parseWorkflowStatePayload(entry.payload) : null

      const changed = entry ? entry.inputHash !== currentHash : true
      return {
        inputSummary,
        output: {
          changeType: entry ? (changed ? 'updated' : 'unchanged') : 'created',
          changed,
          currentHash,
          currentValue,
          found: entry !== null,
          key,
          previousHash: entry?.inputHash ?? null,
          previousValue: parsed?.value ?? null,
          version: parsed?.version ?? 0,
        },
        summary: changed ? `Change detected for "${key}".` : `No change detected for "${key}".`,
        success: true,
      }
    }
    default:
      return workflowToolFailure(inputSummary, `Unsupported workflow tool: ${toolName}`)
  }
}
