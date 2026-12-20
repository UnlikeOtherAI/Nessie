import { isSelectedTeam } from '@nessie/db'
import {
  listActiveCorrections,
  recordCorrection,
  recordCorrectionVerification,
  retireCorrection,
} from '@nessie/memory'
import type { AgenticToolResult } from '../tools.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { summarizeToolInput } from '../tool-util.js'
import { handleRetroRunTraces } from './retro-traces.js'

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

const resolveTeamId = (context: BuiltinToolRuntimeContext): string | null => {
  const candidate = context.channel.owningTeamId ?? context.actorContext.tenant.teamId ?? null
  return isSelectedTeam(candidate) ? candidate : null
}

const isPrivateChannel = (context: BuiltinToolRuntimeContext): boolean =>
  Boolean(context.channel.dmKey) || context.runContext?.channel.visibility === 'private'

const isUntrustedConfinedRun = (context: BuiltinToolRuntimeContext): boolean =>
  Boolean(context.runContext?.emailTriggerReply || context.runContext?.sentryTriageScope)

const handleCorrectionRecord = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  inputSummary: string,
): Promise<AgenticToolResult> => {
  const pool = context.memoryCaptureConfig?.pool
  if (!pool) return fail(inputSummary, 'Memory database pool is unavailable in this run.')
  if (isUntrustedConfinedRun(context)) {
    return fail(inputSummary, 'Cannot save shared team or project corrections from an automated email or Sentry run.')
  }
  if (isPrivateChannel(context)) {
    return fail(
      inputSummary,
      'Shared team/project corrections cannot be written from a private DM or private channel. '
      + 'Confirm and record the rule in a shared project or team channel so private context never leaks.',
    )
  }
  const privateSources = context.consumedSources?.privateConversationSources() ?? []
  if (privateSources.length > 0) {
    return fail(
      inputSummary,
      'This run read private conversation material, so it cannot write a shared team/project correction. '
      + 'Confirm and record the rule in a clean shared channel turn.',
    )
  }
  const teamId = resolveTeamId(context)
  if (!teamId) return fail(inputSummary, 'Select a team before recording a team or project correction.')

  const rule = typeof args.rule === 'string' ? args.rule.trim() : ''
  if (!rule) return fail(inputSummary, 'rule is required (one clear sentence describing what to do).')

  const requestedScope = args.scope === 'team' ? 'team' : 'project'
  const projectId = context.channel.projectId ?? null
  if (requestedScope === 'project' && !projectId) {
    return fail(
      inputSummary,
      'Project-scoped corrections require a project channel or ticket context. '
      + 'Run in a project channel or pass scope="team" for a team-wide rule.',
    )
  }

  const reason = typeof args.reason === 'string' ? args.reason.trim() : undefined

  const result = await recordCorrection(
    {
      actorId: context.agentId,
      actorType: 'agent',
      agentId: context.agentId,
      channelId: context.channel.id,
      organizationId: context.channel.organizationId,
      privateSources: [],
      projectId: requestedScope === 'project' ? projectId : null,
      reason,
      rule,
      scope: requestedScope,
      teamId,
      threadId: context.run.threadId,
      userId: context.run.originatingUserId ?? null,
    },
    pool,
  )

  const scopeLabel = requestedScope === 'project' ? 'project memory' : 'team memory'
  const message = result.isDuplicate
    ? `This correction is already saved in ${scopeLabel}.`
    : `Saved correction to ${scopeLabel}; future engineering runs and coding sessions in this team will load it.`

  return ok(inputSummary, {
    correction: result.correction,
    isDuplicate: result.isDuplicate,
    message,
  })
}

const handleCorrectionList = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  inputSummary: string,
): Promise<AgenticToolResult> => {
  const pool = context.memoryCaptureConfig?.pool
  if (!pool) return fail(inputSummary, 'Memory database pool is unavailable in this run.')
  const teamId = resolveTeamId(context)
  if (!teamId) return ok(inputSummary, { corrections: [], count: 0 })

  const limit = typeof args.limit === 'number' && Number.isFinite(args.limit)
    ? Math.max(1, Math.min(Math.floor(args.limit), 20))
    : 10

  const corrections = await listActiveCorrections(
    {
      agentId: context.agentId,
      channelId: context.channel.id,
      limit,
      organizationId: context.channel.organizationId,
      projectId: context.channel.projectId ?? null,
      teamId,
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
  if (isUntrustedConfinedRun(context)) {
    return fail(inputSummary, 'Cannot verify corrections from an automated email or Sentry run.')
  }
  const teamId = resolveTeamId(context)
  if (!teamId) return fail(inputSummary, 'Select a team before verifying a correction.')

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
        agentId: context.agentId,
        notes,
        organizationId: context.channel.organizationId,
        projectId: context.channel.projectId ?? null,
        teamId,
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

const handleCorrectionRetire = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  inputSummary: string,
): Promise<AgenticToolResult> => {
  const pool = context.memoryCaptureConfig?.pool
  if (!pool) return fail(inputSummary, 'Memory database pool is unavailable in this run.')
  if (isUntrustedConfinedRun(context)) {
    return fail(inputSummary, 'Cannot retire corrections from an automated email or Sentry run.')
  }
  const teamId = resolveTeamId(context)
  if (!teamId) return fail(inputSummary, 'Select a team before retiring a correction.')

  const thoughtId = typeof args.thoughtId === 'string' ? args.thoughtId.trim() : ''
  if (!thoughtId) return fail(inputSummary, 'thoughtId is required.')
  const reason = typeof args.reason === 'string' ? args.reason.trim() : undefined
  try {
    const retired = await retireCorrection(
      {
        actorId: context.agentId,
        actorType: 'agent',
        agentId: context.agentId,
        organizationId: context.channel.organizationId,
        projectId: context.channel.projectId ?? null,
        reason,
        teamId,
        thoughtId,
      },
      pool,
    )
    return ok(inputSummary, { correction: retired })
  } catch (error) {
    return fail(
      inputSummary,
      error instanceof Error ? error.message : 'Unable to retire correction.',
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
    case 'correction_retire':
      return handleCorrectionRetire(context, args, inputSummary)
    case 'retro_run_traces':
      return handleRetroRunTraces(context, args, inputSummary)
    default:
      return null
  }
}
