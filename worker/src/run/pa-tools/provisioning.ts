import { loadConfig } from '@nessie/config'
import { loadLedgerIdentitySettings } from '@nessie/runtime'
import {
  AgentEffortSchema,
  RunCreditLimitSchema,
  AgentVisibilitySchema,
  CreateAgentTriggerBodySchema,
  parseUserId,
  type ChannelRecord,
} from '@nessie/schemas'
import {
  AGENT_BINDING_ERROR_CODES,
  AgentBindingError,
  assertAgentModelSelection,
  bindAgentToChannel,
  checkPolicy,
  createAgentRecord,
  createAgentTrigger,
  createChannelForUser,
  generateAvatarForNewAgent,
  getChannelIfMember,
  isAgentAccessibleToActor,
  ledgerAgentModelCatalogRequestHeaders,
  listAgentsForUser,
  resolveAgentAvatarStyleSafely,
  unreleasedTriggerTypeRefusal,
} from '@nessie/team-admin'
import { ensureCanonicalAgentCore } from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import { z } from 'zod'

import { fileServiceFor } from '../file-service.js'
import { createWorkerKnowledgeProvider } from './knowledge-provider.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { buildVisibleChannelWhere, requireOrganizationAdminMember, resolveActingMember } from './access.js'
import { resolveOperatorAwareMember, type ActingFace } from './project-operator.js'
import { assertOperatorTriggerCreateScope, operatorTriggerFollowUp } from './provisioning-operator-trigger.js'
import { recordChannelDirectoryRead, recordVisibleAgentRead } from './message-search-basis.js'
import { describeResolvedTriggerScope } from './provisioning-document-trigger.js'
import {
  formatAgentMarkdownLink,
  formatChannelMarkdownLink,
  formatSection,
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
  if (args.model !== undefined || args.provider !== undefined) {
    const selection = await assertAgentModelSelection(context.prisma, {
      subscriptionSecrets: context.subscriptionSecrets,
      actingUserId: member.userId,
      config: loadConfig().model,
      ...(process.env.LEDGER_PUBLIC_URL
        ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL }
        : {}),
      model: args.model,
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
    })
    modelSubscriptionId = selection.modelSubscriptionId
  }

  // The same generate-then-attach seam `POST /api/agents` runs, in whatever
  // style this person's portraits are drawn in. Without it an agent created in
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
      userId: member.userId,
    }),
  })

  const agent = await createAgentRecord(context.prisma, {
    ...(generatedAvatar
      ? {
          avatarAttachmentId: generatedAvatar.avatarAttachmentId,
          avatarBackgroundColor: generatedAvatar.avatarBackgroundColor,
        }
      : {}),
    effort: args.effort,
    model: args.model,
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
      + (agent.model ? ` | model=${agent.provider ?? '?'}/${agent.model}` : ' | model=deployment default'),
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

const AgentListInputSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1, 'query cannot be blank — omit it to list every agent you can see.')
    .optional(),
})

/**
 * Channel labels for the bindings a listing already returned. The ids come
 * from `listAgentsForUser`, which filtered every binding through the caller's
 * own channel visibility, so this only puts a name on a channel the caller can
 * already see.
 */
const resolveBoundChannelLabels = async (
  context: BuiltinToolRuntimeContext,
  channelIds: string[],
): Promise<Map<string, string>> => {
  if (channelIds.length === 0) return new Map()
  const channels = await context.prisma.channel.findMany({
    where: {
      id: { in: [...new Set(channelIds)] },
      organizationId: context.channel.organizationId,
    },
    select: { id: true, label: true, type: true, visibility: true },
  })
  // The bindings were already filtered to channels this person can reach, so a
  // non-public label here is material they see through their own membership —
  // a DM's label excepted (message-search-basis.ts).
  recordChannelDirectoryRead(context, channels)
  return new Map(channels.map((channel) => [channel.id, channel.label]))
}

export const runAgentListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AgentListInputSchema.parse(input)
  const member = await resolveActingMember(context)

  // The list the Agents page shows this person, scoped by entitlement: an owner
  // reaches every non-system agent including unbound ones, anybody else reaches
  // an agent through a channel they can see it working in.
  const agents = await listAgentsForUser(
    context.prisma,
    member.userId,
    member.organizationId,
    member.teamId,
    member.isOrganizationAdmin,
  )

  // Narrowing happens here rather than in the query so the entitlement read
  // stays the single shared one; it is a filter over an already-authorized list.
  const needle = args.query?.toLowerCase()
  const matches = needle
    ? agents.filter((agent) =>
      agent.name.toLowerCase().includes(needle)
      || agent.role.toLowerCase().includes(needle))
    : agents

  // Provenance for a delegated read (AGENTS.md: the obligation sits on the
  // read, not on the reply). The rule and why team rows are excluded from
  // it live on the helper.
  recordVisibleAgentRead(context, matches)

  const labels = await resolveBoundChannelLabels(
    context,
    matches.flatMap((agent) => agent.channelIds),
  )
  // Links, as agent_create's are: a raw `agentId=<uuid>` is copied into the
  // reply as it stands. The id agent_update or agent_bind_channel takes is
  // each link's last segment.
  const lines = matches.map((agent) => {
    const channels = agent.channelIds.length === 0
      ? 'not in any channel yet'
      : agent.channelIds
        .map((channelId) =>
          formatChannelMarkdownLink({ id: channelId, label: labels.get(channelId) ?? 'unknown' }))
        .join(', ')
    return `- ${formatAgentMarkdownLink(agent)} | role=${agent.role} | ${channels}`
  })

  const empty = needle
    ? `No agent you can see matches "${args.query}".`
    : 'No agents are visible to you.'

  return {
    inputSummary: needle ? `query="${args.query}"` : 'all',
    outputPreview: formatSection(`Agents (${lines.length})`, lines) || empty,
    toolName: 'agent_list',
  }
}

const AgentBindChannelInputSchema = z.object({
  agentId: z.string().uuid(),
  channelId: z.string().uuid(),
})

export const runAgentBindChannelTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AgentBindChannelInputSchema.parse(input)
  const member = await resolveActingMember(context)

  // Route order, reproduced: channel membership, then the system-channel
  // refusal, then owner, then policy.
  const channel = await getChannelIfMember(
    context.prisma,
    member.userId,
    member.organizationId,
    args.channelId,
    member.teamId,
  )
  if (!channel) {
    throw new Error('Channel not found, or you are not a member of it.')
  }
  if (channel.systemChannelType) {
    throw new Error('Agents cannot be bound to a system-managed conversation.')
  }

  requireOrganizationAdminMember(member, 'bind an agent to a channel')

  const decision = await checkPolicy(
    context.prisma,
    {
      ...member.actorContext,
      // A run's actor context is decorated with the tool being called, which
      // would add a scope the route's chain never carries. The question here is
      // the route's question — may this person bind this agent to this channel.
      actionContext: { ...member.actorContext.actionContext, toolId: undefined },
    },
    'agent',
    'bind',
    { agentId: args.agentId, channelId: args.channelId },
  )
  if (!decision.allowed) {
    throw new Error(`Agent binding denied by policy: ${decision.reasonCode}`)
  }

  let agent
  try {
    agent = await bindAgentToChannel(context.prisma, {
      agentId: args.agentId,
      channelId: args.channelId,
      organizationId: member.organizationId,
      userId: member.userId,
    })
  } catch (error) {
    if (
      error instanceof AgentBindingError
      && error.code === AGENT_BINDING_ERROR_CODES.PRIVATE_VISIBILITY
    ) {
      throw new Error('Private agents cannot be added to channels.')
    }
    throw error
  }
  if (!agent) {
    throw new Error(
      'Agent not found, or it is one this path never places — a Personal '
      + 'Assistant (added through its own presence control) or an external '
      + 'product agent (added by its integration).',
    )
  }

  // The room's name, for the link the model hands on. The membership read
  // above established the caller can see it; a non-public room's name is still
  // its members' alone, so it stamps like any directory read.
  const placed = await context.prisma.channel.findUnique({
    where: { id: args.channelId },
    select: { label: true, type: true, visibility: true },
  })
  if (placed) recordChannelDirectoryRead(context, [{ ...placed, id: args.channelId }])

  return {
    inputSummary: `agentId=${args.agentId} channelId=${args.channelId}`,
    outputPreview:
      `Bound ${formatAgentMarkdownLink(agent)} to `
      + `${formatChannelMarkdownLink({ id: args.channelId, label: placed?.label ?? 'channel' })}. `
      + 'It now answers in that channel.',
    toolName: 'agent_bind_channel',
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
  const { member, operatorProjectId } = await resolveOperatorAwareMember(context)

  requireOrganizationAdminMember(member, 'create a trigger on an agent')

  if (!(await isAgentAccessibleToActor(context.prisma, member.actorContext, agentId))) {
    throw new Error('Agent not found.')
  }
  // On the operator face: itself or an agent of this project, in this project.
  if (operatorProjectId) await assertOperatorTriggerCreateScope(context, { agentId, body, operatorProjectId })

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

  const launchOrigin = isScheduled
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
