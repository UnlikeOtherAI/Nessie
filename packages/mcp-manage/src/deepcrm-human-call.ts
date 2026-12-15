import { applyMcpRequestIdentity } from './mcp-request-identity.js'
import { callInstanceTool, withInstanceMcpConnection } from './mcp-instance-call.js'
import { classifyUoaExchangeFailure, deepCrmToolArguments, UoaDelegatedIdentityError } from '@nessie/runtime'
import type { McpTask, McpToolCallContinuation, McpToolResult } from '@nessie/mcp-client'

import { CustomerProviderError } from '@nessie/team-admin'
import type { DeepCrmMcpIdentityService } from '@nessie/runtime'
import type { McpTransportConfig, UoaSessionIdentity } from '@nessie/schemas'

export type DeepCrmHumanViewer = { userId: string; requestId: string; uoaIdentity: UoaSessionIdentity | undefined }
export type DeepCrmHumanConnection = { mcpUrl: string; identity: DeepCrmMcpIdentityService | null }
export type DeepCrmHumanToolCaller = typeof callInstanceTool

const deepCrmCallFailure = (error: unknown): CustomerProviderError => {
  if (error instanceof CustomerProviderError) return error
  if (error instanceof UoaDelegatedIdentityError) {
    const kind = classifyUoaExchangeFailure(error.exchangeFailure)
    if (kind === 'identity') {
      return new CustomerProviderError('UNAUTHORIZED', 'Sign in again to read this team’s DeepCRM customers.')
    }
    if (kind === 'fault') console.error('[comms] DeepCRM delegation exchange refused', error.message)
    return new CustomerProviderError(
      'UNAVAILABLE',
      'DeepCRM access could not be confirmed with UnlikeOtherAI.',
    )
  }
  return new CustomerProviderError('UNAVAILABLE', 'DeepCRM is unavailable.')
}

export type DeepCrmHumanCall = (tool: string, args: Record<string, unknown>,
  continuation?: McpToolCallContinuation) => Promise<McpToolResult>

type DeepCrmHumanTarget = {
  viewer: DeepCrmHumanViewer
  team: { externalOrgId: string | null; externalTeamId: string | null }
  connection: DeepCrmHumanConnection
}

/** The person, team and instance every human DeepCRM request is signed for, or a refusal before the network. */
const admitDeepCrmHuman = (input: DeepCrmHumanTarget) => {
  const { externalOrgId, externalTeamId } = input.team
  if (!externalOrgId || !externalTeamId) {
    throw new CustomerProviderError(
      'UNAVAILABLE', 'DeepCRM needs a linked UOA organisation and team.',
    )
  }
  const { identity: deepCrmIdentity, mcpUrl } = input.connection
  if (!deepCrmIdentity)
    throw new CustomerProviderError('UNAVAILABLE', 'DeepCRM is not configured on this Nessie instance.')
  const uoa = input.viewer.uoaIdentity
  if (!uoa || uoa.tokenVersion === null || uoa.organizationId !== input.team.externalOrgId) {
    throw new CustomerProviderError(
      'UNAUTHORIZED',
      'Sign in with UnlikeOtherAI to read this team’s DeepCRM customers.',
    )
  }
  const identity = { subject: uoa.subject, tokenVersion: uoa.tokenVersion,
    ...(uoa.assuranceCredentialId ? { assuranceCredentialId: uoa.assuranceCredentialId } : {}) }
  return { identity, team: { externalOrgId, externalTeamId }, deepCrmIdentity, mcpUrl }
}

/** Human-authorized MCP transport shared by Clients reads, editing and CRM sync. */
export const createDeepCrmHumanCall = (input: DeepCrmHumanTarget & {
  /** The MCP network boundary; API and worker use the same default transport. */
  callTool?: DeepCrmHumanToolCaller
}): DeepCrmHumanCall => {
  const { identity, team, deepCrmIdentity, mcpUrl } = admitDeepCrmHuman(input)
  return async (toolName, rawArgs, continuation) => {
    try {
      const args = deepCrmToolArguments(rawArgs)
      const transport = applyMcpRequestIdentity(
        {
          transport: 'http',
          url: mcpUrl,
          headers: deepCrmIdentity.appCredentialHeaders(),
          statelessMcp: true,
        },
        await deepCrmIdentity.humanToolCallHeaders({
          identity,
          team,
          audience: mcpUrl,
          tool: toolName,
          args,
          requestId: input.viewer.requestId,
        }),
      )
      const result = await (input.callTool ?? callInstanceTool)({ transport, toolName, args, timeoutMs: 10000,
        ...(continuation ? { continuation } : {}) })
      if (Buffer.byteLength(JSON.stringify(result.structuredContent ?? null)) > 1_048_576) {
        throw new CustomerProviderError(
          'INVALID_RESPONSE',
          'DeepCRM response exceeded the customer page limit.',
        )
      }
      return result
    } catch (error) {
      throw deepCrmCallFailure(error)
    }
  }
}

export type DeepCrmHumanTaskMethod = 'get' | 'result'
/** The network boundary of a Task read; tests replace it. */
export type DeepCrmHumanTaskCaller = (input: {
  transport: McpTransportConfig
  method: DeepCrmHumanTaskMethod
  taskId: string
  timeoutMs: number
}) => Promise<McpTask | McpToolResult>
export type DeepCrmHumanTaskCall = {
  get(taskId: string): Promise<McpTask>
  result(taskId: string): Promise<McpToolResult>
}

const callDeepCrmHumanTask: DeepCrmHumanTaskCaller = (input) =>
  withInstanceMcpConnection<McpTask | McpToolResult>({ transport: input.transport }, (manager, id) =>
    input.method === 'get'
      ? manager.getTask(id, input.taskId, { timeoutMs: input.timeoutMs })
      : manager.getTaskResult(id, input.taskId, { timeoutMs: input.timeoutMs }))

/** The code DeepCRM answered a Task request with (`NOT_FOUND`), as opposed to a failure to answer. */
const taskRefusalCode = (error: unknown): string | null => {
  for (const candidate of [error, error instanceof Error ? (error as Error & { cause?: unknown }).cause : undefined]) {
    if (!candidate || typeof candidate !== 'object') continue
    const data = (candidate as { data?: unknown }).data
    if (typeof (candidate as { code?: unknown }).code === 'number' && data && typeof data === 'object'
      && typeof (data as { code?: unknown }).code === 'string') return (data as { code: string }).code
  }
  return null
}

/**
 * The person's reads of a DeepCRM Task they started (a bulk upsert): `tasks/get`
 * and `tasks/result` are protocol methods, not tools, so they are signed as a
 * human request with no tool binding (`listCallHeaders`). DeepCRM answers
 * `NOT_FOUND` for a Task outside this team.
 */
export const createDeepCrmHumanTaskCall = (input: DeepCrmHumanTarget & {
  callTask?: DeepCrmHumanTaskCaller
}): DeepCrmHumanTaskCall => {
  const { identity, team, deepCrmIdentity, mcpUrl } = admitDeepCrmHuman(input)
  const read = async (method: DeepCrmHumanTaskMethod, taskId: string) => {
    try {
      const transport = applyMcpRequestIdentity(
        { transport: 'http', url: mcpUrl, headers: deepCrmIdentity.appCredentialHeaders(), statelessMcp: true },
        await deepCrmIdentity.listCallHeaders({ actor: 'human', identity, team, audience: mcpUrl,
          requestId: input.viewer.requestId }),
      )
      return await (input.callTask ?? callDeepCrmHumanTask)({ transport, method, taskId, timeoutMs: 10000 })
    } catch (error) {
      const refused = taskRefusalCode(error)
      if (refused) throw new CustomerProviderError('UPSTREAM_ERROR', 'DeepCRM refused the task request.', undefined,
        refused)
      throw deepCrmCallFailure(error)
    }
  }
  return {
    get: async (taskId) => await read('get', taskId) as McpTask,
    result: async (taskId) => await read('result', taskId) as McpToolResult,
  }
}
