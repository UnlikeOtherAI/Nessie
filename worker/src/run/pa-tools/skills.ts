import {
  listActiveCorrections,
  recordCorrection,
  recordCorrectionVerification,
} from '@nessie/memory'
import {
  CORRECTION_LIST_TOOL_ID,
  CORRECTION_RECORD_TOOL_ID,
  CORRECTION_VERIFY_TOOL_ID,
  SKILL_LOAD_TOOL_ID,
  SKILL_PICKER_SET_TOOL_ID,
} from '@nessie/runtime'
import { SKILLS_PER_RUN_MAX } from '@nessie/schemas'
import { setAgentSkillPicker } from '@nessie/team-admin'
import {
  canLoadAnotherSkill,
  loadEnabledAgentSkills,
  materializeLoadedSkill,
} from '../execute/skill-runtime.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { summarizeToolInput } from '../tool-util.js'
import type { AgenticToolResult } from '../tools.js'

const SKILL_TOOL_NAMES = new Set<string>([
  SKILL_LOAD_TOOL_ID,
  SKILL_PICKER_SET_TOOL_ID,
  CORRECTION_RECORD_TOOL_ID,
  CORRECTION_LIST_TOOL_ID,
  CORRECTION_VERIFY_TOOL_ID,
])

export const isSkillOrCorrectionTool = (toolName: string): boolean =>
  SKILL_TOOL_NAMES.has(toolName)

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

const handleSkillLoad = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  inputSummary: string,
): Promise<AgenticToolResult> => {
  const skillRef = typeof args.skillId === 'string' ? args.skillId.trim() : ''
  const referenceName = typeof args.reference === 'string' && args.reference.trim().length > 0
    ? args.reference.trim()
    : null
  if (!skillRef) return fail(inputSummary, 'skillId is required (slug or UUID of an enabled skill).')

  const skills = context.skillRuntime
    ? context.skillRuntime.skills
    : await loadEnabledAgentSkills(context.prisma, {
        agentId: context.agentId,
        organizationId: context.channel.organizationId,
      })

  const normalized = skillRef.startsWith('skill:') ? skillRef.slice('skill:'.length) : skillRef
  const matched = skills.find((skill) => skill.slug === normalized || skill.id === normalized)
  if (!matched) {
    return fail(
      inputSummary,
      `Skill "${skillRef}" is not switched on for this agent. Open the skills capability guide to see enabled skills.`,
    )
  }

  if (referenceName) {
    const ref = matched.references.find((entry) => entry.name === referenceName)
    if (!ref) {
      const available = matched.references.map((entry) => entry.name).join(', ') || 'none'
      return fail(
        inputSummary,
        `Reference "${referenceName}" was not found on skill "${matched.slug}". Available references: ${available}.`,
      )
    }
    return ok(inputSummary, {
      body: ref.body,
      mimeType: ref.mimeType,
      reference: ref.name,
      skillSlug: matched.slug,
    })
  }

  if (context.skillRuntime && !canLoadAnotherSkill(context.skillRuntime, matched.id)) {
    return fail(
      inputSummary,
      `At most ${SKILLS_PER_RUN_MAX} skills may be loaded in one run.`,
    )
  }

  const { block } = await materializeLoadedSkill(matched)
  context.skillRuntime?.loadedSkillIds.add(matched.id)

  const preloadedTools: string[] = []
  if (context.toolCatalog && matched.toolIds.length > 0) {
    const loadable = matched.toolIds.filter((id) => !id.startsWith('group:'))
    for (const operationId of loadable) {
      const result = context.toolCatalog.execute({ action: 'load', operationIds: [operationId] })
      if (result.success && result.loaded) {
        preloadedTools.push(...result.loaded)
      }
    }
  }

  return ok(inputSummary, {
    instructions: block,
    name: matched.name,
    preloadedTools,
    references: matched.references.map((ref) => ref.name),
    revision: matched.revision,
    rules: matched.rules,
    slug: matched.slug,
  })
}

const handleSkillPickerSet = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  inputSummary: string,
): Promise<AgenticToolResult> => {
  if (typeof args.enabled !== 'boolean') {
    return fail(inputSummary, 'enabled (boolean) is required.')
  }
  if (context.skillRuntime?.pickerToggledThisRun) {
    return fail(inputSummary, 'skill_picker_set may be called at most once per run.')
  }

  const reason = typeof args.reason === 'string' && args.reason.trim().length > 0
    ? args.reason.trim().slice(0, 200)
    : undefined
  const liveUserId = context.run.interactive
    ? (context.actorContext.actionContext.effectiveUserId ?? context.run.originatingUserId ?? null)
    : null

  let actorKind: 'person' | 'agent' = 'agent'
  let actorId = context.agentId
  let cause: 'asked' | 'own_judgement' = 'own_judgement'
  let editActor: { organizationId: string; userId: string } | undefined

  if (liveUserId) {
    const member = await context.prisma.organizationMember.findFirst({
      select: { role: true },
      where: {
        deactivatedAt: null,
        organizationId: context.channel.organizationId,
        userId: liveUserId,
      },
    })
    if (member) {
      actorKind = 'person'
      actorId = liveUserId
      cause = 'asked'
      editActor = { organizationId: context.channel.organizationId, userId: liveUserId }
    }
  }

  try {
    const updated = await setAgentSkillPicker(context.prisma, {
      actor: editActor,
      actorId,
      actorKind,
      agentId: context.agentId,
      cause,
      enabled: args.enabled,
      organizationId: context.channel.organizationId,
      reason,
      runId: context.run.id,
    })
    if (context.skillRuntime) context.skillRuntime.pickerToggledThisRun = true
    return ok(inputSummary, updated)
  } catch (error) {
    return fail(inputSummary, error instanceof Error ? error.message : 'Unable to update skill picker.')
  }
}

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
    return fail(inputSummary, error instanceof Error ? error.message : 'Unable to verify correction.')
  }
}

export const dispatchSkillOrCorrectionTool = async (
  toolName: string,
  args: Record<string, unknown>,
  context: BuiltinToolRuntimeContext,
): Promise<AgenticToolResult> => {
  const inputSummary = summarizeToolInput(args)
  switch (toolName) {
    case SKILL_LOAD_TOOL_ID:
      return handleSkillLoad(context, args, inputSummary)
    case SKILL_PICKER_SET_TOOL_ID:
      return handleSkillPickerSet(context, args, inputSummary)
    case CORRECTION_RECORD_TOOL_ID:
      return handleCorrectionRecord(context, args, inputSummary)
    case CORRECTION_LIST_TOOL_ID:
      return handleCorrectionList(context, args, inputSummary)
    case CORRECTION_VERIFY_TOOL_ID:
      return handleCorrectionVerify(context, args, inputSummary)
    default:
      return fail(inputSummary, `Unknown skill tool: ${toolName}`)
  }
}
