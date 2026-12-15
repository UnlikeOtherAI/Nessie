export { runAgentAvatarGenerateTool } from './agent-avatar-generation.js'

import { loadConfig } from '@nessie/config'
import {
  AgentAvatarBackgroundColorSchema,
  AgentEffortSchema, AgentContextStrategySchema, AgentModelTierSchema, AgentThinkingSchema,
  storedAgentThinkingOf,
  RunCreditLimitSchema,
  VoiceNameSchema,
} from '@nessie/schemas'
import {
  assertAgentModelSelection,
  isOrganisationModelLane,
  ledgerAgentModelCatalogRequestHeaders,
  readAgentRecordForActor,
  updateAgentAvatar,
  updateAgentRecord,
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
import { describeAgentModel } from './agent-model-description.js'
import { formatSection } from './tool-output.js'
import { describeBoundChannelIds, resolveBoundChannelReferences } from './bound-channel-references.js'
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
  describeAgentModel(config),
  `model subscription: ${config.modelSubscriptionId ?? 'organisation/default lane'}`,
  `local inference binding: ${config.localInferenceBindingId ?? 'none'}`,
  `voice: ${config.voiceName ?? 'default'}`,
  `effort: ${config.effort ?? 'medium'}`,
  `working context: ${config.contextStrategy ?? 'standard'}`,
  `default run credit target (advice, never a stop): ${config.defaultRunCreditCap ?? 'not set'}`,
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
    sourceActor: member.actorContext, isOrganizationAdmin: member.isOrganizationAdmin,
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
    const references = await resolveBoundChannelReferences(context, result.record.channelIds)
    lines.push(`channels: ${describeBoundChannelIds(result.record.channelIds, references)}`)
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
  modelTier: AgentModelTierSchema.optional(),
  thinking: AgentThinkingSchema.optional(),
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
  const { agentId, thinking: thinkingWord, ...patch } = AgentUpdateInputSchema.parse(input)
  const thinking = thinkingWord === undefined ? undefined : storedAgentThinkingOf(thinkingWord)
  const member = await resolveActingMember(context)

  // A tool that takes an id ships with the read that resolves it: the same
  // entitlement the Agents list applies, so an agent this person could not have
  // seen is indistinguishable from one that does not exist.
  const existing = await readAgentRecordForActor(context.prisma, {
    agentId,
    sourceActor: member.actorContext, isOrganizationAdmin: member.isOrganizationAdmin,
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

  // A delegated tool can carry its owner's acting-user proof. It cannot spend a pending
  // computer choice on a team agent, even if the owner prepared it in another window.
  if (patch.localInferenceBindingId && existing.config.visibility !== 'private') {
    throw new Error('The computer owner must connect this model in the team agent’s settings.')
  }

  // The resulting choice, validated exactly as `PUT /api/v1/agents/:agentId`
  // validates it: a tier the team is offered, or a person's own model.
  let modelSubscriptionId: string | null | undefined
  if (patch.model !== undefined || patch.provider !== undefined || patch.modelSubscriptionId !== undefined
    || patch.modelTier !== undefined || thinking !== undefined) {
    const stored = await context.prisma.agent.findFirst({
      where: { id: agentId, organizationId: member.organizationId },
      select: { localInferenceBindingId: true, model: true, modelSubscriptionId: true, modelTier: true,
        ownerUserId: true, provider: true, teamId: true, thinking: true },
    })
    const toTier = patch.modelTier !== undefined && patch.provider === undefined && patch.model === undefined
    const nextProvider = toTier ? null : patch.provider ?? stored?.provider ?? null
    const selection = await assertAgentModelSelection(context.prisma, {
      agentId,
      localInferenceBindingId: patch.localInferenceBindingId ?? stored?.localInferenceBindingId ?? null,
      subscriptionSecrets: context.subscriptionSecrets,
      actingUserId: member.userId,
      actingUserIsOrganizationAdmin: member.isOrganizationAdmin,
      sourceActor: member.actorContext,
      config: loadConfig().model,
      ...(process.env.LEDGER_PUBLIC_URL
        ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL }
        : {}),
      model: toTier ? null : patch.model ?? stored?.model ?? null,
      modelTier: patch.modelTier,
      // Only for the provider it was linked under, as the route does.
      ...(patch.modelSubscriptionId !== undefined
        ? { modelSubscriptionId: patch.modelSubscriptionId }
        : stored?.modelSubscriptionId && nextProvider === stored.provider
        ? { modelSubscriptionId: stored.modelSubscriptionId }
        : {}),
      organizationId: member.organizationId,
      ownerUserId:
        patch.ownerUserId === undefined ? stored?.ownerUserId ?? null : patch.ownerUserId,
      previousThinking: stored?.thinking ?? null,
      previousTier: stored && isOrganisationModelLane(stored) ? stored.modelTier : null,
      provider: nextProvider,
      requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
        actorContext: member.actorContext,
        ledgerIdentity: context.ledgerIdentity,
      }),
      teamId: stored?.teamId,
      thinking,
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
          sourceActor: member.actorContext, assuranceResolver: context.uoaAssuranceResolver,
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
  const recordPatch = { ...patch, ...(thinking === undefined ? {} : { thinking }) }
  delete recordPatch.speakingStyle
  delete recordPatch.systemPrompt
  const agent = await updateAgentRecord(
    context.prisma,
    agentId,
    {
      organizationId: member.organizationId,
      sourceActor: member.actorContext, assuranceResolver: context.uoaAssuranceResolver,
      uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      userId: member.userId,
    },
    {
      ...recordPatch,
      ...(modelSubscriptionId === undefined ? {} : { modelSubscriptionId }),
      ...(patch.ownerUserId === undefined ? {} : { ownerUserId: patch.ownerUserId }),
      organizationId: member.organizationId,
    },
    context.personalInferenceConfig, { humanAuthority: context.humanAuthorityAdmission },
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
      describeAgentModel(agent)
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
      sourceActor: member.actorContext, assuranceResolver: context.uoaAssuranceResolver,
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
