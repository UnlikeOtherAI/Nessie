import { Prisma } from '@prisma/client'
import { claimThreadRunOrPend, enqueueRunExecution } from '@nessie/db'
import {
  AgentHandoffBriefMetadataSchema,
  AgentHandoffDoorwayMetadataSchema,
  AgentHandoffToolInputSchema,
  AgentHandoffToolOutputSchema,
  parseAgentId,
  parseChannelId,
  parseThreadId,
  parseUserId,
  withActionContext,
} from '@nessie/schemas'
import { consumeActorHumanAuthority, prepareDerivedActorHumanAuthority, resolveDisclosureViewer } from '@nessie/runtime'
import {
  deliverGlobalAgentBrief,
  ensureGlobalAgentBootstrap,
  getGlobalAgentBlueprint,
  listGlobalAgentBlueprints,
  type GlobalAgentBlueprint,
} from '@nessie/team-admin'

import { createAgentMessage } from '../execute/agent-message.js'
import { type BasisScope } from '../execute/disclosure-basis.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import {
  computeDelegatedPostBasis,
  insertMessageBasis,
  insertPrivateConversationSources,
  requireConsumedSources,
} from './tool-message-basis.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember, resolveRunTeamId } from './access.js'

/**
 * `agent_handoff` — pass the conversation to a global agent (D8).
 *
 * What it writes: a hidden server-authored `system` brief into the requesting
 * person's own home DM with the target global agent, the run that brief starts,
 * and one ordinary doorway message back in the room the ask came from. Nothing
 * else, and nothing carrying authority the origin run did not already have.
 *
 * Spec: docs/plans/2026-09-02-agent-designer-global-agent.md (D8).
 */

/**
 * A repeat ask, a queue retry, or a continuation run (new `runId`, same
 * request) inside this window converges on the briefing already waiting rather
 * than writing a second one. Ten minutes is the span of one conversation about
 * one thing; past it, coming back is a new ask and deserves a fresh brief.
 */
const HANDOFF_COOLDOWN_MS = 10 * 60_000
/** After this the row stops being the live handoff for the (person, target) pair. */
const HANDOFF_EXPIRY_MS = 60 * 60_000

const namedTargets = (): string =>
  listGlobalAgentBlueprints().map((blueprint) => blueprint.slug).join(', ') || 'none'

const resolveTargetBlueprint = (target: string): GlobalAgentBlueprint => {
  const blueprint = getGlobalAgentBlueprint(target)
  // `home` is checked as well as existence: a blueprint homed anywhere but a
  // per-user DM has no private surface to brief, and v1 ships none.
  if (!blueprint || blueprint.home !== 'per_user_dm') {
    throw new Error(
      `There is no built-in specialist called "${target}". Available: ${namedTargets()}.`,
    )
  }
  return blueprint
}

/**
 * The human this handoff is *for*.
 *
 * Deliberately the actor, never `effectiveUserId`. A Personal Assistant
 * presence in a shared room carries its owner's `effectiveUserId` while a
 * different member did the asking — keying the DM on the effective user would
 * open, and brief, the wrong person's private conversation. Requiring an
 * interactive turn from a user actor also refuses every unattended, trigger,
 * subtask and agent-authored run in one condition rather than four.
 */
const requireRequestingHuman = (context: BuiltinToolRuntimeContext): string => {
  if (context.run.interactive !== true) {
    throw new Error(
      'A handoff opens someone\'s private conversation with a specialist, so it only '
      + 'happens on a live turn from the person themselves — not on a scheduled or '
      + 'automated run.',
    )
  }
  if (context.actorContext.actor.actorType !== 'user') {
    throw new Error(
      'This run has no person asking, so there is nobody to hand the conversation to.',
    )
  }
  return context.actorContext.actor.actorId
}

/**
 * The brief's disclosure basis: the origin run's consumed sources, minus what
 * the destination DM already implies, minus every scope the requester already
 * satisfies.
 *
 * The second subtraction is the load-bearing one and it is not a nicety. The
 * requester is the DM's only member, so a basis they cannot satisfy makes every
 * later reply in that DM unreadable by the one person it is for — the Designer
 * silenced in its own home. They heard the brief's content in the origin thread
 * already, so subtracting what they can reach withholds nothing from anybody.
 *
 * The rule itself now lives in `tool-message-basis.ts`
 * (`computeDelegatedPostBasis`), beside the other stamping a tool does, because
 * `agent_conversation_start` writes the same kind of message — one run's post
 * that starts another run — and had to make the same two subtractions. What
 * stays here is the one thing that is genuinely the handoff's: the destination
 * is always the requester's own single-member DM, so the requester's scopes are
 * always the right second subtraction.
 */
export const computeHandoffBriefBasis = (input: {
  consumed: readonly BasisScope[]
  destination: {
    channelId: string
    organizationId: string
    projectId: string | null
    teamId: string
  }
  requesterScopes: readonly BasisScope[]
  targetAgentId: string
}): BasisScope[] =>
  computeDelegatedPostBasis({
    consumed: input.consumed,
    destination: input.destination,
    requesterScopes: input.requesterScopes,
    targetAgentIds: [input.targetAgentId],
  })

export const runAgentHandoffTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const consumedSources = requireConsumedSources(context)
  const args = AgentHandoffToolInputSchema.parse(input)
  const blueprint = resolveTargetBlueprint(args.target)
  const requesterUserId = requireRequestingHuman(context)

  const runContext = context.runContext
  if (!runContext) {
    throw new Error('Unable to resolve the current conversation.')
  }
  const organizationId = context.channel.organizationId

  const organization = await context.prisma.organization.findUnique({ where: { id: organizationId },
    select: { externalOrgId: true } })
  // An unbound install owns its local requester membership. A bound run cannot
  // exchange its owner's captured proof for the person who happened to ask.
  const requesterContext = !organization?.externalOrgId ? { ...context, actorContext: {
    ...context.actorContext, actionContext: { ...context.actorContext.actionContext,
      effectiveUserId: parseUserId(requesterUserId) },
  } } : context
  const membership = await resolveActingMember(requesterContext)
  if (membership.userId !== requesterUserId) throw new Error('The requesting person must authorize this handoff.')

  // Idempotent, and the same function login runs — the person may never have
  // opened this DM.
  const home = await ensureGlobalAgentBootstrap(context.prisma, {
    blueprint,
    organizationId,
    teamId: resolveRunTeamId(context),
    userId: requesterUserId,
  })
  const destination = await context.prisma.channel.findUniqueOrThrow({
    where: { id: home.channelId },
    select: { id: true, organizationId: true, projectId: true, teamId: true },
  })

  const viewer = await resolveDisclosureViewer(
    context.prisma,
    organizationId,
    requesterUserId,
    // Judged in the team this conversation works in.
    { teamId: resolveRunTeamId(context), uoaIdentity: context.actorContext.actionContext.uoaIdentity },
  )
  const briefBasis = computeHandoffBriefBasis({
    consumed: consumedSources.list(),
    destination: {
      channelId: destination.id,
      organizationId: destination.organizationId,
      projectId: destination.projectId,
      teamId: destination.teamId,
    },
    requesterScopes: viewer.kind === 'user' ? viewer.scopes : [],
    targetAgentId: home.agentId,
  })

  // The target run acts as the requester, on their own home DM, on an
  // interactive turn — the three conditions the identity-tool gate reads
  // (`resolveDelegatedRequesterUserId`). The tenant is deliberately the origin
  // run's, not the hidden system team's: it decides Ledger attribution, and an
  // ordinary message typed into this DM carries the poster's session tenant too.
  const targetActorContext = withActionContext(
    {
      ...membership.actorContext,
      actor: {
        ...membership.actorContext.actor,
        actorId: requesterUserId,
        actorType: 'user' as const,
        roles: [membership.role],
      },
    },
    {
      agentId: parseAgentId(home.agentId),
      channelId: parseChannelId(destination.id),
      effectiveUserId: parseUserId(requesterUserId),
      threadId: parseThreadId(home.threadId),
    },
  )

  const derived = organization?.externalOrgId
    ? await prepareDerivedActorHumanAuthority(membership.actorContext, targetActorContext) : null
  if (organization?.externalOrgId && (derived?.decision.status !== 'allowed' || !derived.actorContext)) {
    throw new Error('The original author must authorize this handoff again.')
  }
  const destinationActorContext = derived?.actorContext ?? targetActorContext

  const now = new Date()
  const committed = await context.prisma.$transaction(async (tx) => {
    if (organization?.externalOrgId
      && (await consumeActorHumanAuthority(tx, destinationActorContext)).status !== 'allowed') {
      throw new Error('The original author must authorize this handoff again.')
    }
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`agent-handoff:${requesterUserId}:${blueprint.slug}`}, 0)
      )
    `
    const active = await tx.agentHandoffRequest.findFirst({
      where: {
        expiresAt: { gt: now },
        requestedByUserId: requesterUserId,
        supersededAt: null,
        targetSlug: blueprint.slug,
      },
      orderBy: { createdAt: 'desc' },
      select: { cooldownUntil: true, destinationChannelId: true, id: true },
    })
    if (active && active.cooldownUntil > now) {
      return { channelId: active.destinationChannelId, kind: 'existing' as const }
    }
    if (active) {
      await tx.agentHandoffRequest.update({
        data: { supersededAt: now },
        where: { id: active.id },
      })
    }

    // The one shared delivery (`deliverGlobalAgentBrief`): a hidden `system`
    // row rather than a `user` one under the person's id, `claimThreadRunOrPend`
    // so a busy home DM pends instead of double-running the agent, and the
    // queue key as the crash guard beneath the cooldown row. The Agent Designer
    // sidebar's "Continue in chat" hands its draft over through the same
    // function, so the two mechanisms cannot drift apart.
    const brief = await deliverGlobalAgentBrief(tx, { claimThreadRunOrPend, enqueueRunExecution }, {
      agentId: home.agentId,
      content: args.brief,
      destinationChannelId: destination.id,
      idempotencyKey: `handoff:${runContext.run.id}:${blueprint.slug}`,
      launchParentRunId: runContext.run.id,
      metadata: AgentHandoffBriefMetadataSchema.parse({
        fromAgentId: context.agentId,
        originChannelId: runContext.channel.id,
        originRunId: runContext.run.id,
        originThreadId: runContext.run.threadId,
        requestedByUserId: requesterUserId,
        targetSlug: blueprint.slug,
      }) as Prisma.InputJsonValue,
      organizationId,
      requesterActorContext: destinationActorContext,
      threadId: home.threadId,
    })
    await insertMessageBasis(tx, {
      basis: briefBasis,
      messageId: brief.briefMessageId,
      organizationId,
    })
    // The destination DM can imply some scopes for the requester, but it never
    // changes who authored a private source. The target run must inherit that
    // author so it cannot turn the brief into an unscoped export.
    await insertPrivateConversationSources(tx, context, {
      messageId: brief.briefMessageId,
      organizationId,
    })

    await tx.agentHandoffRequest.create({
      data: {
        briefMessageId: brief.briefMessageId,
        cooldownUntil: new Date(now.getTime() + HANDOFF_COOLDOWN_MS),
        destinationChannelId: destination.id,
        destinationThreadId: home.threadId,
        expiresAt: new Date(now.getTime() + HANDOFF_EXPIRY_MS),
        fromAgentId: context.agentId,
        organizationId,
        originRunId: runContext.run.id,
        requestedByUserId: requesterUserId,
        targetAgentId: home.agentId,
        targetSlug: blueprint.slug,
      },
    })

    // The doorway: an ordinary agent-authored message, not an interactive card.
    // Card `link` blocks require an absolute https URL and card actions carry no
    // navigation, and a pressable card left by a run that has ended would
    // re-enter the wake machinery. The client renders `agentHandoffDoorway` as
    // an internal navigation affordance instead.
    const doorway = await createAgentMessage(tx, runContext, {
      agentId: context.agentId,
      content:
        `I've handed this to the ${blueprint.name} — continue there and it will pick `
        + 'up from what I passed on.',
      metadata: {
        agentHandoffDoorway: AgentHandoffDoorwayMetadataSchema.parse({
          channelId: destination.id,
          targetName: blueprint.name,
          targetSlug: blueprint.slug,
          threadId: home.threadId,
        }),
      } as Prisma.InputJsonValue,
      role: 'assistant',
      threadId: runContext.run.threadId,
      ...(runContext.replyRootMessageId
        ? { rootMessageId: runContext.replyRootMessageId }
        : {}),
    })

    return { doorway, kind: 'created' as const }
  })

  if (committed.kind === 'created') {
    const reply = runContext.replyRootMessageId
      ? await applyRunReplyBookkeeping(
        context.prisma,
        runContext,
        committed.doorway.createdAt,
      )
      : undefined
    await publishMessageCreated(context.realtimeTransport, runContext, {
      content: committed.doorway.content,
      messageId: committed.doorway.id,
      role: 'assistant',
      ...(committed.doorway.basis.length > 0 ? { restricted: true } : {}),
      ...(reply ? { reply } : {}),
    })
  }

  const output = AgentHandoffToolOutputSchema.parse({
    channelId: committed.kind === 'created' ? destination.id : committed.channelId,
    status: committed.kind === 'created' ? 'handed_off' : 'already_open',
    target: blueprint.slug,
    targetName: blueprint.name,
  })
  return {
    inputSummary: `target=${blueprint.slug} briefChars=${args.brief.length}`,
    outputPreview: JSON.stringify(output),
    toolName: 'agent_handoff',
  }
}
