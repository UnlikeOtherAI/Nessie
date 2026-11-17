import { loadConfig } from '@nessie/config'
import { loadLedgerIdentitySettings } from '@nessie/runtime'
import {
  AgentEffortSchema,
  AgentModelTierSchema, AgentThinkingSchema, storedAgentThinkingOf,
  type AgentModelTier,
  type StoredAgentThinking,
  RunCreditLimitSchema,
  AgentVisibilitySchema,
  CreateAgentTriggerBodySchema,
  parseUserId,
  type ChannelRecord,
} from '@nessie/schemas'
import {
  assertAgentModelSelection,
  createAgentRecord,
  createAgentTrigger,
  createChannelForUser,
  generateAvatarForNewAgent,
  isAgentAccessibleToActor,
  ledgerAgentModelCatalogRequestHeaders,
  resolveAgentAvatarStyleSafely,
  unreleasedTriggerTypeRefusal,
} from '@nessie/team-admin'
import { ensureCanonicalAgentCore } from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import { z } from 'zod'

import { fileServiceFor } from '../file-service.js'
import { describeAgentModel } from './agent-model-description.js'
import { createWorkerKnowledgeProvider } from './knowledge-provider.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { buildVisibleChannelWhere, requireOrganizationAdminMember, resolveActingMember } from './access.js'
import { resolveOperatorAwareMember, type ActingFace } from './project-operator.js'
import { assertOperatorTriggerCreateScope, operatorTriggerFollowUp } from './provisioning-operator-trigger.js'
import { recordChannelDirectoryRead, recordVisibleAgentRead } from './message-search-basis.js'
import { assertOwnTriggerScope } from './own-trigger-scope.js'
import { describeResolvedTriggerScope } from './provisioning-document-trigger.js'
import {
  formatAgentMarkdownLink,
  formatChannelMarkdownLink,
  formatTriggerMarkdownLink,
} from './tool-output.js'

/**
 * Team provisioning from chat: list the agents you can see, create a
 * channel, create an agent, bind an agent to a channel, arm a trigger.
 *
 * Each tool calls the very same service function its REST route calls and
 * reproduces that route's authorization exactly — no weaker, no stronger.
 * `GET /api/agents`, `POST /api/channels` and `POST /api/agents` carry only
 * `requireActorContext`, so those three are open to any active member;
 * bindings and triggers are owner-gated, and bindings additionally require
 * channel membership, refuse every system-managed conversation (the Personal
 * Assistant's DM, an external agent's, a global agent's home), and pass the
 * `agent`/`bind` policy check.
 *
 * Disclosure: `agent_list` is the read here, and it stamps its scopes (see
 * below). `channel_create` and `agent_create` are writes whose outputs name
 * only the row they just wrote — no scoped source enters the run's context
 * through them, so there is deliberately no sink call on those two rather than
 * a no-op one. `agent_bind_channel` and `agent_trigger_create` link the room
 * (and the agent) they name, and those names are read, so they stamp exactly
 * as `agent_list` stamps the same names — and, like its labels, a room's name
 * is read only through the caller's own channel visibility. The ids themselves
 * had to come from a read that did stamp: `agent_list` here, or
 * `channel_find`/`channel_list`.
 */

// Whether this deployment signs Ledger calls is read once, exactly as
// api/src/routes/triggers.ts reads it: never a per-request or per-user decision.
const ledgerSigningConfigured = loadLedgerIdentitySettings() !== null

/** Where a trigger with no fixed thread wakes its agent, said beside the channel link. */
const TARGET_CHANNEL_PHRASES: Partial<Record<string, string>> = {
  ticket_changed: ' | each ticket\'s work thread opens in',
  document_changed: ' | each document change is reviewed in its own thread in',
}

const describeChannel = (channel: ChannelRecord): string =>
  `#${channel.label} (${channel.projectName} / ${channel.teamName})`

const ChannelCreateInputSchema = z.object({
  label: z.string().min(1, 'label is required.'),
  projectId: z.string().uuid(),
  teamId: z.string().uuid(),
  // `private` is not offered to a model. It is the stored value for DMs and
  // system surfaces, not a choice: a person who wants "not everyone" means
  // `protected`, which has a member list somebody can ask to join.
  visibility: z.enum(['public', 'protected']).optional(),
})

/**
 * The visibility a channel lands on when the model named none.
 *
 * A global agent's home DM (`system_agent`) is one person's private team:
 * they asked for a channel, and nobody else asked for anything. Defaulting that
 * to `public` publishes a room to the whole organisation on the strength of an
 * omitted argument, which is the opposite of what was asked for. Structural —
 * the destination's own channel type, never a reading of the conversation.
 *
 * The Personal Assistant's own default is deliberately left alone: changing it
 * changes behaviour for every existing caller, and that is a separate decision.
 */
const resolveNewChannelVisibility = (
  context: BuiltinToolRuntimeContext,
  face: ActingFace,
  requested: 'public' | 'protected' | undefined,
): 'public' | 'protected' | 'private' => {
  if (requested) return requested
  // An agent setting a project up for the person talking to it opens nothing
  // to the whole organisation on an omitted argument either: a room it makes
  // is theirs to open up (docs/plans/2026-09-23-ticket-driven-agents/
  // setup-and-ui.md → "The project-operator capability").
  if (face === 'project_operator') return 'protected'
  return context.channel.systemChannelType === 'system_agent' ? 'private' : 'public'
}

export const runChannelCreateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = ChannelCreateInputSchema.parse(input)
  const { face, member } = await resolveOperatorAwareMember(context)

  // An invalid name and a taken slug both throw messages written for a person
  // (the route turns them into 400/409), so they travel to the model as they are.
  const channel = await createChannelForUser(context.prisma, {
    label: args.label,
    organizationId: member.organizationId,
    projectId: args.projectId,
    selectedTeamId: member.teamId,
    teamId: args.teamId,
    userId: member.userId,
    visibility: resolveNewChannelVisibility(context, face, args.visibility),
  })
  if (!channel) {
    throw new Error('That team does not belong to this organisation.')
  }

  // The link is what the person is handed, and it carries the id the calls
  // that follow take (agent_bind_channel), exactly as agent_create's does: a
  // raw `channelId=<uuid>` beside it was copied into the reply as it stood.
  // What to do next is the tool description's to say, not the result's.
  return {
    inputSummary: `label="${args.label}"`,
    outputPreview: [
      `Created ${describeChannel(channel)}: ${formatChannelMarkdownLink(channel)}`,
      `slug=${channel.slug ?? ''} | visibility=${channel.visibility}`,
      'You are its owner.',
    ].join('\n'),
    toolName: 'channel_create',
  }
}

const AgentCreateInputSchema = z.object({
  name: z.string().min(1, 'name is required.'),
  role: z.string().min(1).optional(),
  systemPrompt: z.string().optional(),
  modelTier: AgentModelTierSchema.optional(),
  thinking: AgentThinkingSchema.optional(),
  model: z.string().optional(),
  provider: z.string().optional(),
  modelSubscriptionId: z.string().uuid().optional(),
  effort: AgentEffortSchema.optional(),
  defaultRunCreditCap: RunCreditLimitSchema.nullish(),
  toolPolicy: z.record(z.string(), z.boolean()).optional(),
  visibility: AgentVisibilitySchema.optional(),
  ownerUserId: z.string().uuid().optional(),
}).strict()

export const runAgentCreateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AgentCreateInputSchema.parse(input)
  const member = await resolveActingMember(context)
  const agentTeamId = member.actorContext.tenant.teamId
  if (!agentTeamId) {
    throw new Error('An agent belongs to a team, and this conversation is not in one. Open a team first.')
  }

  if (
    args.visibility === 'private'
    && args.ownerUserId !== undefined
    && args.ownerUserId !== member.userId
  ) {
    throw new Error('A private agent can only be created for you.')
  }

  // The SAME validator the route uses, not a second copy: a Ledger pair must
  // exist in the catalogue, and a `subscription/<key>` pair must belong to the
  // acting person. Chat cannot mint an agent pointing at a model that will fail
  // on its first run, nor at somebody else's personal plan.
  let modelSubscriptionId: string | null = null
  let modelTier: AgentModelTier | undefined
  let thinking: StoredAgentThinking | undefined
  if (args.model !== undefined || args.provider !== undefined || args.modelTier !== undefined
    || args.thinking !== undefined) {
    const selection = await assertAgentModelSelection(context.prisma, {
      subscriptionSecrets: context.subscriptionSecrets,
      actingUserId: member.userId,
      actingUserIsOrganizationAdmin: member.isOrganizationAdmin,
      sourceActor: member.actorContext,
      config: loadConfig().model,
      ...(process.env.LEDGER_PUBLIC_URL
        ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL }
        : {}),
      model: args.model,
      modelTier: args.modelTier,
      // Which of two linked accounts at one provider: the validator resolves a
      // single link on its own and refuses to guess between two.
      ...(args.modelSubscriptionId ? { modelSubscriptionId: args.modelSubscriptionId } : {}),
      organizationId: member.organizationId,
      ownerUserId: member.userId,
      provider: args.provider,
      requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
        actorContext: member.actorContext,
        ledgerIdentity: context.ledgerIdentity,
      }),
      teamId: context.actorContext.tenant.teamId,
      ...(args.thinking === undefined ? {} : { thinking: storedAgentThinkingOf(args.thinking) }),
    })
    modelSubscriptionId = selection.modelSubscriptionId
    modelTier = selection.modelTier ?? undefined
    thinking = selection.thinking ?? undefined
  }

  // The same generate-then-attach seam `POST /api/agents` runs, in the
  // team's portrait style. Without it an agent created in
  // chat was the only faceless one in the team. A failed picture never fails
  // the creation — the seam resolves to undefined and the agent is created
  // without one.
  let avatarFailure: string | null = null
  const generatedAvatar = await generateAvatarForNewAgent({
    actorContext: member.actorContext,
    agent: {
      name: args.name,
      role: args.role ?? 'assistant',
      systemPrompt: args.systemPrompt,
    },
    config: loadConfig().model,
    fileService: fileServiceFor(context.prisma),
    ledgerIdentity: context.ledgerIdentity,
    modelClient: context.modelClient,
    // A silent failure here is what left a person looking at a blank tile with
    // nobody able to say why: the seam swallowed the error and the tool output
    // never mentioned a portrait at all, so the agent that just built them an
    // agent could not tell them it had no face. The reason now goes two ways —
    // into the tool output for the person, and into the worker log for an
    // operator, mirroring `request.log.warn` on `POST /api/agents`. A reason
    // that exists only inside a chat transcript is a reason nobody can query.
    onFailure: (error) => {
      avatarFailure = error instanceof Error ? error.message : 'unknown error'
      console.warn(
        `[worker.agent-avatar] generation failed for "${args.name}"; `
        + 'creating the agent without one',
        avatarFailure,
      )
    },
    style: await resolveAgentAvatarStyleSafely(context.prisma, {
      organizationId: member.organizationId,
      teamId: context.actorContext.tenant.teamId ?? null,
    }),
  })

  const agent = await createAgentRecord(context.prisma, {
    sourceActor: member.actorContext,
    ...(generatedAvatar
      ? {
          avatarAttachmentId: generatedAvatar.avatarAttachmentId,
          avatarBackgroundColor: generatedAvatar.avatarBackgroundColor,
          avatarOrigin: 'generated' as const,
          avatarStyle: generatedAvatar.avatarStyle,
        }
      : {}),
    effort: args.effort,
    model: args.model,
    ...(modelTier ? { modelTier } : {}),
    ...(thinking ? { thinking } : {}),
    modelSubscriptionId,
    name: args.name,
    organizationId: member.organizationId,
    // Mirrors `POST /api/agents`: the person who asked for the agent stewards
    // it. `member` is the live OrganizationMember resolved at call time, not
    // the run's enqueue-time snapshot.
    ownerUserId: member.userId,
    projectId: context.actorContext.tenant.projectId,
    provider: args.provider,
    role: args.role ?? 'assistant',
    defaultRunCreditCap: args.defaultRunCreditCap,
    systemPrompt: args.systemPrompt,
    // The team this conversation works in, never the run's raw tenant team
    // (a hidden system team in a home DM).
    teamId: agentTeamId,
    toolPolicy: args.toolPolicy,
    visibility: args.visibility,
  })

  await ensureCanonicalAgentCore(
    context.prisma,
    createWorkerKnowledgeProvider(context),
    fileServiceFor(context.prisma),
    {
      agentId: agent.id,
      attribution: attributionFromActorContext(context.actorContext),
      authorId: member.userId,
      authorType: 'user',
      organizationId: member.organizationId,
      provisionOnly: true,
      uploaderId: member.userId,
    },
  )

  // Data, not instructions. This text is what the Designer relays, and it
  // relayed it closely: raw `agentId=`/`channelId=` UUIDs and a "give them
  // this reason word for word" meant for itself both reached the person. The
  // agent and its home are links it can hand over as they are (the id is the
  // link's last segment for the calls that need one), and quoting the portrait
  // reason is a rule in the Designer's own prompt.
  return {
    inputSummary: `name="${args.name}"`,
    outputPreview: [
      `Created agent ${formatAgentMarkdownLink(agent)} (${agent.role})`
      + ` | ${describeAgentModel(agent)}`,
      agent.homeChannelId
        // A private agent's home is created beside it, under its name.
        ? `Lives in: its private home, ${formatChannelMarkdownLink({ id: agent.homeChannelId, label: agent.name })}.`
        : 'Lives in: nowhere yet — add it to any channel.',
      generatedAvatar
        ? 'portrait: generated'
        : `portrait: none (reason: "${avatarFailure ?? 'unknown error'}")`,
    ].join('\n'),
    toolName: 'agent_create',
  }
}

const AgentTriggerCreateInputSchema = CreateAgentTriggerBodySchema.extend({
  agentId: z.string().uuid(),
})

export const runAgentTriggerCreateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { agentId, ...body } = AgentTriggerCreateInputSchema.parse(input)
  const unreleased = unreleasedTriggerTypeRefusal(body.type)
  if (unreleased) throw new Error(unreleased)
  const { member, operatorProjectId } = await resolveOperatorAwareMember(context, 'agent_trigger_create')

  requireOrganizationAdminMember(member, 'create a trigger on an agent')

  if (!(await isAgentAccessibleToActor(context.prisma, member.actorContext, agentId))) {
    throw new Error('Agent not found.')
  }
  // On the operator face: itself or an agent of this project, in this project.
  if (operatorProjectId) await assertOperatorTriggerCreateScope(context, { agentId, body, operatorProjectId })

  await assertOwnTriggerScope(context, member, agentId, body)

  const isScheduled = body.type === 'scheduled' || body.type === 'interval'
  const teamId =
    context.actorContext.tenant.teamId ?? context.actorContext.actionContext.teamId
  if (isScheduled && !teamId) {
    throw new Error(
      'Scheduled triggers need an active team, so every future run keeps the original team scope.',
    )
  }
  // A signing deployment cannot fire a schedule whose creator left no UOA
  // identity: it would mint a trigger that fails at every sweep forever. Refuse
  // now, while there is somebody to tell.
  if (
    isScheduled
    && ledgerSigningConfigured
    && !context.actorContext.actionContext.uoaIdentity
  ) {
    throw new Error(
      'Scheduled triggers require an UnlikeOtherAI SSO session. Sign in through SSO and ask again.',
    )
  }

  const launchOrigin = teamId
    ? {
        organizationId: context.actorContext.tenant.organizationId,
        ...(context.actorContext.tenant.projectId
          ? { projectId: context.actorContext.tenant.projectId }
          : {}),
        teamId: teamId!,
        // Captured here because this is the only moment a real session exists.
        // A fire has none, and signing a Ledger call needs the UOA team
        // the creator was acting in.
        ...(context.actorContext.actionContext.uoaIdentity
          ? { uoaIdentity: context.actorContext.actionContext.uoaIdentity }
          : {}),
        userId: parseUserId(member.userId),
      }
    : undefined

  // A ticket trigger's refusal names its fields (`TriggerConfigRefusalError`),
  // and travels to the model as it is; every other type answers null.
  const trigger = await createAgentTrigger(context.prisma, agentId, body, {
    actorContext: member.actorContext,
    authorUserId: member.userId,
    ...(context.actorContext.actionContext.uoaIdentity
      ? { authorUoaIdentity: context.actorContext.actionContext.uoaIdentity }
      : {}),
    ...(launchOrigin ? { launchOrigin } : {}),
  })
  if (!trigger) {
    throw new Error(
      'Trigger configuration is invalid. Check the schedule, and that the agent is bound to the target channel.',
    )
  }

  // The trigger, the agent it fires and the room it posts into, as links the
  // model hands on as they are — a raw `triggerId=`/`channelId=` is copied
  // into the reply as it stands. Each id a later call takes is its link's
  // last segment.
  // The agent's name was reached through the caller's own standing (the
  // access check above), so it stamps as agent_list stamps it. The room's was
  // not: `createAgentTrigger` checks only that the agent is bound there, and
  // resolves a thread's room server-side. So the label is read through the
  // caller's own channel visibility, exactly as agent_list's labels are; a
  // room they cannot see is linked without its name and stamps nothing.
  const [target, room, scope] = await Promise.all([
    context.prisma.agent.findUnique({
      where: { id: agentId },
      select: { name: true, visibility: true },
    }),
    trigger.targetChannelId
      ? context.prisma.channel.findFirst({
        where: {
          AND: [
            buildVisibleChannelWhere(member.organizationId, member.userId, member.teamId),
            { id: trigger.targetChannelId },
          ],
        },
        select: { id: true, label: true, type: true, visibility: true },
      })
      : null,
    describeResolvedTriggerScope(context, member, trigger),
  ])
  if (target) recordVisibleAgentRead(context, [{ id: agentId, visibility: target.visibility }])
  if (room) recordChannelDirectoryRead(context, [room])
  const triggerLink = formatTriggerMarkdownLink({
    id: trigger.id,
    name: trigger.name ?? `${trigger.type} trigger`,
  })

  return {
    inputSummary: `agentId=${agentId} type=${body.type}`,
    outputPreview: [
      `Created ${trigger.name ? `${trigger.type} trigger ${triggerLink}` : triggerLink}`
      + ` for ${formatAgentMarkdownLink({ id: agentId, name: target?.name ?? 'the agent' })}`,
      `status=${trigger.status}`
      + (trigger.nextRunAt ? ` | next run ${trigger.nextRunAt}` : '')
      + (trigger.targetChannelId
        ? `${TARGET_CHANNEL_PHRASES[trigger.type] ?? ' | posts into'} `
          + formatChannelMarkdownLink({ id: trigger.targetChannelId, label: room?.label ?? 'channel' })
        : ''),
      ...scope,
      ...(trigger.webhookApiKey
        ? ['A webhook key was generated; read it from the Triggers page rather than chat.']
        : []),
      ...(operatorProjectId ? await operatorTriggerFollowUp(context, member, trigger, operatorProjectId) : []),
    ].join('\n'),
    toolName: 'agent_trigger_create',
  }
}
