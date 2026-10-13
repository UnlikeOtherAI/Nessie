import { loadConfig } from '@nessie/config'
import {
  AgentAvatarBackgroundColorSchema,
  AgentAvatarStyleSchema,
  AgentEffortSchema, AgentContextStrategySchema,
  RunCreditLimitSchema,
  VoiceNameSchema,
} from '@nessie/schemas'
import {
  assertAgentEditAuthority,
  assertAgentModelSelection,
  generateAgentAvatar,
  IN_TOOL_IMAGE_TIMEOUT_MS,
  isAgentAccessibleToActor,
  ledgerAgentModelCatalogRequestHeaders,
  readAgentRecordForActor,
  resolveAgentAvatarStyle,
  styleForGeneration,
  updateAgentAvatar,
  updateAgentRecord,
  writeAgentAvatarStyle,
  type AgentConfigProjection,
} from '@nessie/team-admin'
import {
  canReadKnowledgePageVersion,
  readCanonicalAgentCore,
  writeCanonicalAgentCore,
} from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import { z } from 'zod'

import { fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import { formatSection } from './tool-output.js'
import { createWorkerKnowledgeProvider } from './knowledge-provider.js'
import { resolveKnowledgeAccessViewers } from './knowledge.js'
import { recordKnowledgeVersionRead } from './knowledge-basis.js'

/**
 * Reading and rewriting an agent's configuration from chat.
 *
 * Each tool calls the very same shared function the agent page's
 * controls call — `readAgentRecordForActor` for the record the detail page
 * reads out of the entitled list, `updateAgentRecord` / `updateAgentAvatar` for
 * the writes — so the conversation and the form cannot disagree about who may
 * do what. Authority is decided inside those functions, from the agent's
 * ownership state and the live `OrganizationMember` row at call time, and their
 * refusals are already written for a person, so they travel to the model as
 * they are.
 *
 * Spec: docs/plans/2026-09-02-agent-designer-global-agent.md (D4).
 */

const AgentReadInputSchema = z.object({
  agentId: z.string().uuid(),
})

const describeToolPolicy = (
  policy: AgentConfigProjection['toolPolicy'],
): string => {
  const entries = Object.entries(policy ?? {})
  if (entries.length === 0) return 'defaults only (no explicit entries)'
  const on = entries.filter(([, value]) => value).map(([key]) => key)
  const off = entries.filter(([, value]) => !value).map(([key]) => key)
  return [
    on.length ? `allowed: ${on.join(', ')}` : '',
    off.length ? `denied: ${off.join(', ')}` : '',
  ].filter(Boolean).join(' | ')
}

const describeConfig = (
  config: AgentConfigProjection,
  core?: { speakingStyle: string; systemPrompt: string } | null,
): string[] => [
  `name: ${config.name}`,
  `role: ${config.role}`,
  `visibility: ${config.visibility}${config.systemManaged ? ' (Nessie-managed)' : ''}`,
  `owner: ${config.owner
    ? `${config.owner.displayName ?? config.owner.userId} (${config.owner.ownerState})`
    : 'team-owned'}`,
  `model: ${config.model ? `${config.provider ?? '?'}/${config.model}` : 'deployment default'}`,
  `model subscription: ${config.modelSubscriptionId ?? 'organisation/default lane'}`,
  `local inference binding: ${config.localInferenceBindingId ?? 'none'}`,
  `voice: ${config.voiceName ?? 'default'}`,
  `effort: ${config.effort ?? 'medium'}`,
  `working context: ${config.contextStrategy ?? 'standard'}`,
  `default run credit budget: ${config.defaultRunCreditCap ?? 'not set'}`,
  `to-dos: ${config.todosEnabled ? 'on (built-in agents keep each requester’s inventory private in their own home)' : 'off'}`,
  `tool policy: ${describeToolPolicy(config.toolPolicy)}`,
  `instructions:\n${core?.systemPrompt.trim() || config.systemPrompt?.trim() || '(none)'}`,
  ...(core ? [`working style:\n${core.speakingStyle.trim() || '(none)'}`] : []),
]

export const runAgentReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AgentReadInputSchema.parse(input)
  const member = await resolveActingMember(context)

  const result = await readAgentRecordForActor(context.prisma, {
    agentId: args.agentId,
    isOrganizationAdmin: member.isOrganizationAdmin,
    organizationId: member.organizationId,
    teamId: member.teamId,
    userId: member.userId,
  })
  if (!result) {
    throw new Error('Agent not found, or you cannot reach it.')
  }

  // An agent's full configuration is a scoped source: its instructions can name
  // material the reader is entitled to and a later reader of this reply is not.
  // The `agent:` scope resolves through the shared live agent-visibility
  // predicate, so the person who just read it satisfies it by construction.
  context.consumedSources?.add({ scopeId: args.agentId, scopeType: 'agent' })

  const { disclosureViewer } = await resolveKnowledgeAccessViewers(context)
  const core = await readCanonicalAgentCore(context.prisma, fileServiceFor(context.prisma), {
    agentId: args.agentId,
    authorize: async (document) => {
      if (!canReadKnowledgePageVersion(document, disclosureViewer)) {
        throw new Error('The agent instructions retain a source you can no longer read.')
      }
      recordKnowledgeVersionRead(context, document)
    },
    organizationId: member.organizationId,
  })
  const lines = describeConfig(result.config, core)
  if (core) {
    lines.push(
      `core revisions: ${core.documents.map((document) => `${document.role} v${document.versionNumber}`).join(', ') || 'none'}`,
    )
  }
  if (result.record) {
    lines.push(
      `channels: ${result.record.channelIds.length === 0
        ? 'not in any channel'
        : result.record.channelIds.join(', ')}`,
    )
  } else {
    lines.push(
      'This agent is managed by Nessie itself: its configuration is fixed by '
      + 'the deployment, nobody can edit it, and its activity is not readable '
      + 'here.',
    )
  }

  return {
    inputSummary: `agentId=${args.agentId}`,
    outputPreview: formatSection(`Agent "${result.config.name}"`, lines),
    toolName: 'agent_read',
  }
}

const AgentUpdateInputSchema = z.object({
  agentId: z.string().uuid(),
  name: z.string().min(1).optional(),
  role: z.string().min(1).optional(),
  speakingStyle: z.string().nullable().optional(),
  systemPrompt: z.string().optional(),
  model: z.string().optional(),
  provider: z.string().optional(),
  modelSubscriptionId: z.string().uuid().nullable().optional(),
  localInferenceBindingId: z.string().uuid().nullable().optional(),
  effort: AgentEffortSchema.optional(),
  contextStrategy: AgentContextStrategySchema.optional(),
  defaultRunCreditCap: RunCreditLimitSchema.nullish(),
  toolPolicy: z.record(z.string(), z.boolean()).optional(),
  todosEnabled: z.boolean().optional(),
  ownerUserId: z.string().uuid().nullish(),
  voiceName: VoiceNameSchema.nullish(),
}).strict()

export const runAgentUpdateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { agentId, ...patch } = AgentUpdateInputSchema.parse(input)
  const member = await resolveActingMember(context)

  // A tool that takes an id ships with the read that resolves it: the same
  // entitlement the Agents list applies, so an agent this person could not have
  // seen is indistinguishable from one that does not exist.
  const existing = await readAgentRecordForActor(context.prisma, {
    agentId,
    isOrganizationAdmin: member.isOrganizationAdmin,
    organizationId: member.organizationId,
    teamId: member.teamId,
    userId: member.userId,
  })
  if (!existing) {
    throw new Error('Agent not found, or you cannot reach it.')
  }
  if (existing.config.systemManaged) {
    // The service refuses this too; saying it here means the person gets an
    // explanation rather than a raw code.
    throw new Error(
      `"${existing.config.name}" is one of Nessie's own built-in agents. It is `
      + 'defined by the deployment, so nobody — including organisation owners — '
      + 'can change its instructions, model or tools.',
    )
  }

  // The resulting pair, validated against the agent's owner-to-be, exactly as
  // `PUT /api/agents/:agentId` validates it: chat cannot point an agent at a
  // model that will fail on its first run, nor at somebody else's personal plan.
  let modelSubscriptionId: string | null | undefined
  if (patch.model !== undefined || patch.provider !== undefined || patch.modelSubscriptionId !== undefined) {
    const stored = await context.prisma.agent.findFirst({
      where: { id: agentId, organizationId: member.organizationId },
      select: { model: true, modelSubscriptionId: true, ownerUserId: true, provider: true, teamId: true },
    })
    const selection = await assertAgentModelSelection(context.prisma, {
      agentId,
      subscriptionSecrets: context.subscriptionSecrets,
      actingUserId: member.userId,
      config: loadConfig().model,
      ...(process.env.LEDGER_PUBLIC_URL
        ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL }
        : {}),
      model: patch.model ?? stored?.model ?? undefined,
      // Only for the provider it was linked under: a stored pointer carried
      // across a provider change is validated against the wrong set of links
      // and refuses a move that is perfectly legitimate. Same reasoning as
      // `PUT /api/agents/:agentId`.
      ...(patch.modelSubscriptionId !== undefined
        ? { modelSubscriptionId: patch.modelSubscriptionId }
        : stored?.modelSubscriptionId
        && (patch.provider ?? stored.provider) === stored.provider
        ? { modelSubscriptionId: stored.modelSubscriptionId }
        : {}),
      organizationId: member.organizationId,
      ownerUserId:
        patch.ownerUserId === undefined ? stored?.ownerUserId ?? null : patch.ownerUserId,
      // Same grandfathering as the route: an agent already on a pair the
      // organisation switched off stays editable; moving one onto a disabled
      // pair is refused.
      previousSelection: { model: stored?.model, provider: stored?.provider },
      provider: patch.provider ?? stored?.provider ?? undefined,
      requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
        actorContext: member.actorContext,
        ledgerIdentity: context.ledgerIdentity,
      }),
      teamId: stored?.teamId,
    })
    modelSubscriptionId = selection.modelSubscriptionId
  }

  let canonicalCore: Awaited<ReturnType<typeof writeCanonicalAgentCore>> | null = null
  if (patch.systemPrompt !== undefined || patch.speakingStyle !== undefined) {
    canonicalCore = await writeCanonicalAgentCore(
      context.prisma,
      createWorkerKnowledgeProvider(context),
      fileServiceFor(context.prisma),
      {
        actor: {
          organizationId: member.organizationId,
          uoaIdentity: context.actorContext.actionContext.uoaIdentity,
          userId: member.userId,
        },
        agentId,
        attribution: attributionFromActorContext(context.actorContext),
        organizationId: member.organizationId,
        ...(patch.speakingStyle === undefined ? {} : { speakingStyle: patch.speakingStyle }),
        ...(patch.systemPrompt === undefined ? {} : { systemPrompt: patch.systemPrompt }),
        userId: member.userId,
      },
    )
  }
  const recordPatch = { ...patch }
  delete recordPatch.speakingStyle
  delete recordPatch.systemPrompt
  const agent = await updateAgentRecord(
    context.prisma,
    agentId,
    {
      organizationId: member.organizationId,
      uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      userId: member.userId,
    },
    {
      ...recordPatch,
      ...(modelSubscriptionId === undefined ? {} : { modelSubscriptionId }),
      ...(patch.ownerUserId === undefined ? {} : { ownerUserId: patch.ownerUserId }),
      organizationId: member.organizationId,
    },
  )
  if (!agent) {
    throw new Error('Agent not found.')
  }

  const changed = Object.keys(patch).filter(
    (key) => patch[key as keyof typeof patch] !== undefined,
  )
  return {
    inputSummary: `agentId=${agentId} fields=${changed.join(',') || 'none'}`,
    outputPreview: [
      `Updated agent "${agent.name}" (${agent.role})`,
      `changed: ${changed.join(', ') || 'nothing'}`,
      `model=${agent.model ? `${agent.provider ?? '?'}/${agent.model}` : 'deployment default'}`
      + ` | effort=${agent.effort ?? 'medium'}`,
      ...(canonicalCore
        ? [`core revisions: ${canonicalCore.documents.map((document) => `${document.role} v${document.versionNumber}`).join(', ')}`]
        : []),
    ].join('\n'),
    toolName: 'agent_update',
  }
}
export { runAgentToolCatalogTool } from './agent-catalogue.js'

export {
  runAgentDeepWaterAccessSetTool,
  runAgentToolAccessInspectTool,
  runAgentToolAccessSetTool,
} from './agent-access.js'

const AgentAvatarUpdateInputSchema = z.object({
  agentId: z.string().uuid(),
  avatarAttachmentId: z.string().uuid().nullish(),
  avatarBackgroundColor: AgentAvatarBackgroundColorSchema.optional(),
})

export const runAgentAvatarUpdateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AgentAvatarUpdateInputSchema.parse(input)
  const member = await resolveActingMember(context)

  // Found inside the run's team only, as the agent page finds it: another
  // team's agent answers as a missing one.
  const agent = await updateAgentAvatar(
    context.prisma,
    args.agentId,
    {
      organizationId: member.organizationId,
      teamId: member.teamId,
      uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      userId: member.userId,
    },
    args.avatarAttachmentId ?? null,
    args.avatarBackgroundColor,
  )
  if (!agent) {
    throw new Error('Agent not found.')
  }

  return {
    inputSummary: `agentId=${args.agentId}`,
    outputPreview: args.avatarAttachmentId
      ? `Set the portrait for "${agent.name}".`
      : `Cleared the portrait for "${agent.name}".`,
    toolName: 'agent_avatar_update',
  }
}

const AgentAvatarGenerateInputSchema = z.object({
  agentId: z.string().uuid(),
  instructions: z.string().trim().min(1).max(1_000).optional(),
  style: AgentAvatarStyleSchema.optional(),
})

/**
 * Draw an agent a new portrait, the same billed generation the avatar dialog
 * runs, and set it.
 *
 * `POST /api/agents/:agentId/avatar/generate` followed by
 * `PATCH /api/agents/:agentId/avatar` is exactly what a person does in that
 * dialog: generate a preview, then keep it. Both routes gate on
 * `assertAgentEditAuthority` / `canEditAgent` over the same row, so mirroring
 * them is one authority check and the two shared functions they call. The
 * conversation has no preview step to accept — the picture arrives in the
 * agent's tile — so the tool completes both halves rather than inventing a
 * third state a person would have to confirm.
 *
 * A named `style` is the person's durable taste and is remembered through the
 * settings cascade; `instructions` describe this one portrait and are not.
 * Remembering is best-effort: an organisation that locked a house style refuses
 * the write, and the portrait it just drew is still theirs.
 */
export const runAgentAvatarGenerateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  if (context.runContext?.run.personalInferenceSnapshot != null) {
    throw new Error('Requested portrait generation is unsupported by this personal ChatGPT source. '
      + 'Choose a source with image generation support.')
  }
  const args = AgentAvatarGenerateInputSchema.parse(input)
  const member = await resolveActingMember(context)

  const agent = await context.prisma.agent.findFirst({
    where: { id: args.agentId, organizationId: member.organizationId },
    select: {
      id: true,
      name: true,
      organizationId: true,
      ownerUserId: true,
      role: true,
      systemManaged: true,
      systemPrompt: true,
      visibility: true,
    },
  })
  // Same order as the route: an agent this person cannot reach is not found,
  // and only then is the question whether they may rewrite it.
  if (
    !agent
    || !(await isAgentAccessibleToActor(
      context.prisma,
      member.actorContext,
      args.agentId,
    ))
  ) {
    throw new Error('Agent not found.')
  }
  await assertAgentEditAuthority(
    context.prisma,
    {
      organizationId: member.organizationId,
      uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      userId: member.userId,
    },
    agent,
  )

  if (!context.modelClient) {
    throw new Error(
      'Image generation is not configured on this deployment, so no portrait '
      + 'can be drawn here. The agent keeps its tile colour.',
    )
  }

  const target = {
    organizationId: member.organizationId,
    teamId: context.actorContext.tenant.teamId ?? null,
    userId: member.userId,
  }
  const remembered = await resolveAgentAvatarStyle(context.prisma, target)
  const { pinned, style } = styleForGeneration(remembered, args.style)

  const generated = await generateAgentAvatar({
    actorContext: member.actorContext,
    agent: {
      id: agent.id,
      name: agent.name,
      role: agent.role,
      systemPrompt: agent.systemPrompt,
    },
    config: loadConfig().model,
    fileService: fileServiceFor(context.prisma),
    // A redraw asked for in chat is a tool call, and a tool call that waits
    // longer than the loop allows is killed without a reason to report.
    imageTimeoutMs: IN_TOOL_IMAGE_TIMEOUT_MS,
    ...(args.instructions ? { instructions: args.instructions } : {}),
    ledgerIdentity: context.ledgerIdentity,
    modelClient: context.modelClient,
    ...(style ? { style } : {}),
  })

  const updated = await updateAgentAvatar(
    context.prisma,
    args.agentId,
    {
      organizationId: member.organizationId,
      teamId: member.teamId,
      uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      userId: member.userId,
    },
    generated.avatarAttachmentId,
    generated.avatarBackgroundColor,
  )
  if (!updated) {
    throw new Error('Agent not found.')
  }

  // Data, not instructions: what to tell the person about a pinned style is
  // the Designer prompt's rule, the same as the portrait reason (F9).
  let remembrance = ''
  if (pinned && args.style && args.style !== style) {
    remembrance =
      ` style: pinned at the ${remembered.lockedAtScope} level; the requested `
      + `"${args.style}" was not applied.`
  } else if (args.style && args.style !== remembered.style) {
    try {
      await writeAgentAvatarStyle(context.prisma, { ...target, style: args.style })
      remembrance = ` Saved "${args.style}" as their portrait style for next time.`
    } catch (error) {
      remembrance =
        ' The picture is set, but their style preference could not be saved: '
        + `${error instanceof Error ? error.message : 'unknown error'}`
    }
  }

  return {
    inputSummary: `agentId=${args.agentId}${args.style ? ` style="${args.style}"` : ''}`,
    outputPreview:
      `Drew and set a new portrait for "${updated.name}"`
      + `${style ? ` in the ${style} style` : ''}.${remembrance}`,
    toolName: 'agent_avatar_generate',
  }
}
