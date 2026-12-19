import {
  listActiveCorrections,
  recordCorrection,
  recordCorrectionVerification,
} from '@nessie/memory'
import type { AgenticToolResult } from '../tools.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { summarizeToolInput } from '../tool-util.js'

const ok = (inputSummary: string, payload: unknown): AgenticToolResult => ({
  inputSummary,
  output: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2),
  success: true,
})

const fail = (inputSummary: string, message: string): AgenticToolResult => ({
  correctable: true,
  inputSummary,
  output: message,
  success: false,
})

const handleCorrectionRecord = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  inputSummary: string,
): Promise<AgenticToolResult> => {
  const pool = context.memoryCaptureConfig?.pool
  if (!pool) return fail(inputSummary, 'Memory database pool is unavailable in this run.')
  const rule = typeof args.rule === 'string' ? args.rule.trim() : ''
  if (!rule) return fail(inputSummary, 'rule is required (one clear sentence describing what to do).')

  const requestedScope = args.scope === 'organization' ? 'organization' : 'project'
  const scope = requestedScope === 'project' && context.channel.projectId ? 'project' : 'organization'
  const reason = typeof args.reason === 'string' ? args.reason.trim() : undefined

  const result = await recordCorrection(
    {
      actorId: context.agentId,
      actorType: 'agent',
      agentId: context.agentId,
      channelId: context.channel.id,
      organizationId: context.channel.organizationId,
      projectId: context.channel.projectId ?? null,
      reason,
      rule,
      scope,
      threadId: context.run.threadId,
      userId: context.run.originatingUserId ?? null,
    },
    pool,
  )
  return ok(inputSummary, {
    correction: result.correction,
    isDuplicate: result.isDuplicate,
    message: result.isDuplicate
      ? 'This correction is already saved in team memory.'
      : 'Saved correction to team memory; future runs and coding sessions will retrieve it automatically.',
  })
}

const handleCorrectionList = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  inputSummary: string,
): Promise<AgenticToolResult> => {
  const pool = context.memoryCaptureConfig?.pool
  if (!pool) return fail(inputSummary, 'Memory database pool is unavailable in this run.')
  const limit = typeof args.limit === 'number' && Number.isFinite(args.limit)
    ? Math.max(1, Math.min(Math.floor(args.limit), 20))
    : 10
  const query = typeof args.query === 'string' ? args.query.trim() : undefined

  const corrections = await listActiveCorrections(
    {
      agentId: context.agentId,
      channelId: context.channel.id,
      limit,
      organizationId: context.channel.organizationId,
      projectId: context.channel.projectId ?? null,
      query,
    },
    pool,
  )
  return ok(inputSummary, { corrections, count: corrections.length })
}

const handleCorrectionVerify = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  inputSummary: string,
): Promise<AgenticToolResult> => {
  const pool = context.memoryCaptureConfig?.pool
  if (!pool) return fail(inputSummary, 'Memory database pool is unavailable in this run.')
  const thoughtId = typeof args.thoughtId === 'string' ? args.thoughtId.trim() : ''
  const verdict = args.verdict === 'kept' || args.verdict === 'recurred' ? args.verdict : null
  if (!thoughtId || !verdict) {
    return fail(inputSummary, 'thoughtId and verdict ("kept" or "recurred") are required.')
  }
  const notes = typeof args.notes === 'string' ? args.notes.trim() : undefined
  try {
    const updated = await recordCorrectionVerification(
      {
        actorId: context.agentId,
        actorType: 'agent',
        notes,
        organizationId: context.channel.organizationId,
        thoughtId,
        verdict,
      },
      pool,
    )
    return ok(inputSummary, { correction: updated })
  } catch (error) {
    return fail(
      inputSummary,
      error instanceof Error ? error.message : 'Unable to verify correction.',
    )
  }
}

export const dispatchCorrectionTool = (
  toolName: string,
  args: Record<string, unknown>,
  context: BuiltinToolRuntimeContext,
): Promise<AgenticToolResult> | null => {
  const inputSummary = summarizeToolInput(args)
  switch (toolName) {
    case 'correction_record':
      return handleCorrectionRecord(context, args, inputSummary)
    case 'correction_list':
      return handleCorrectionList(context, args, inputSummary)
    case 'correction_verify':
      return handleCorrectionVerify(context, args, inputSummary)
    default:
      return null
  }
}
