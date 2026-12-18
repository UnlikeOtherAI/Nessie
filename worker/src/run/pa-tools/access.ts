import { isAdminRole } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'
import { channelInTeamWhere, isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import {
  resolveAccessibleScopes,
  type ScopeResolutionMode,
} from '@nessie/memory'
import type { SpaceViewerPrincipal } from '@nessie/knowledge'
import { TICKET_WORK_PURPOSE, type AuthorizedActionContext } from '@nessie/schemas'
import { resolveRunLiveEntitlements } from '../run-live-authority.js'
import { prepareDerivedActorHumanAuthority, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

export type ChannelAgent = {
  id: string
  name: string
  role: string
  systemPrompt: string | null
}

// The user this run acts on behalf of: the actor itself for an interactive
// (user-actor) run, or the delegated effectiveUserId when an agent acts for a
// user (the personal assistant acting for its owner, or a DM-homed global
// agent acting for the sole member of its home DM). Null when there is no user
// to act as.
//
// VERIFIED CORRECT FOR GLOBAL AGENTS AS WRITTEN — no re-keying needed. This
// resolves from `effectiveUserId`, which the message-create route stamps for
// every delegated system DM (`isDelegatedSystemDmChannelType`), not from
// `agentKind`. `requireActingUserId` and `resolveActingMember` build on it, so
// the Agent Designer's identity tools already act as the person whose home DM
// they are running in, and `resolveActingMember` still re-reads that person's
// live `OrganizationMember` role at call time.
// Takes the actor context alone so callers that hold one without a full tool
// runtime context — the structural mailbox-send gate runs before any tool is
// built — resolve the acting user identically. They must: the gate reading
// `effectiveUserId` raw while the tool fell back to the actor left a person's
// own mailbox invisible to the gate and its send approval unpinned.
export const effectiveUserIdOfActor = (actorContext: {
  actionContext: { effectiveUserId?: string | null }
  actor: { actorId: string; actorType: string }
}): string | null =>
  actorContext.actionContext.effectiveUserId
  ?? (actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null)

export const resolveEffectiveUserId = (
  context: Pick<BuiltinToolRuntimeContext, 'actorContext'>,
): string | null => effectiveUserIdOfActor(context.actorContext)

/** The actor context with its tenant team set to the run's team (`resolveRunTeamId`). */
export const actorContextInTeam = (
  actorContext: AuthorizedActionContext,
  teamId: string | null,
): AuthorizedActionContext => ({
  ...actorContext,
  // A database id, so it is carried as it is rather than re-validated; the
  // no-team id is carried as no team.
  tenant: {
    ...actorContext.tenant,
    teamId: (isSelectedTeam(teamId) ? teamId : undefined) as AuthorizedActionContext['tenant']['teamId'],
  },
})

// The personal assistant is a delegate of its owner: it acts as that user and,
// unlike a shared agent, is not restricted to channels the bot is bound to. Its
// reach is still the owner's own reach (public + member channels) — being a
// delegate exempts it from the binding gate, not from the owner's visibility.
// True only when this run is the PA and it has an owner to act as.
//
// DELIBERATELY STILL PA-KEYED. Its one consumer (`schedule_task`) uses it to
// waive the *binding* check on a cross-channel target, and a DM-homed global
// agent is genuinely bound — to exactly one channel, its own home DM. Waiving
// the check for it would let it schedule posts into rooms it is not in.
export const isDelegatingPersonalAssistant = (
  context: BuiltinToolRuntimeContext,
): boolean =>
  context.agentKind === 'personal_assistant'
  && resolveEffectiveUserId(context) !== null

// The user id a tool acts as: the user actor for an interactive run, or the
// delegated owner for the personal assistant's runs. Throws when neither exists
// (a non-delegating agent has no user to act as).
export const requireActingUserId = (
  context: Pick<BuiltinToolRuntimeContext, 'actorContext'>,
): string => {
  const userId = resolveEffectiveUserId(context)
  if (!userId) {
    // Ticket work acts as the agent and never reconstructs a person
    // (docs/standards/ticket-work.md), so say that rather than a code.
    throw new Error(context.actorContext.actionContext.purpose === TICKET_WORK_PURPOSE
      ? 'This tool acts for a person, and ticket work has none behind it: you act as yourself. '
        + 'Ask the people on the ticket in a comment instead.'
      : 'This tool requires a user actor context.')
  }
  return userId
}

export type ActingMember = {
  // The acting user as the actor, so a write is attributed to the person and a
  // policy check reads their live role — not the assistant agent running the loop.
  // Its tenant team is the run's team, so every check that reads it stays there.
  actorContext: AuthorizedActionContext
  // Owner or admin — the pair that reaches a project the person is not a
  // member of (`canModifyProject` / `isProjectAccessibleToUser`).
  isOrganizationAdmin: boolean
  organizationId: string
  role: string
  /** The run's team (`resolveRunTeamId`): every project and channel read stays inside it. */
  teamId: string
  userId: string
  /** UOA, not a local membership row, proved this person active in the team just now. */
  uoaMembershipVerified?: true
}

/**
 * The team a run acts in (docs/standards/team-model.md → "The team is the data
 * boundary"): the owning team of its channel's project — `Project.teamId`, or
 * the team that project anchors before the backfill — never `Channel.teamId`,
 * which can be a hidden system team. A direct message or home is in its team's
 * channel root, so it answers like any room. Only a context built without its
 * room loaded falls back to the team its person had selected
 * (`tenant.teamId`); with neither it matches no team at all.
 */
export const resolveRunTeamId = (
  context: Pick<BuiltinToolRuntimeContext, 'actorContext'> & { channel: { owningTeamId?: string | null } },
): string =>
  context.channel.owningTeamId ?? selectedTeamIdOf(context.actorContext.tenant)

/**
 * The acting user plus their CURRENT organization role.
 *
 * The API re-reads the membership row on every request rather than trusting the
 * session claim, so a demoted owner loses owner routes immediately. A run's
 * `actorContext` is a snapshot taken when the run was enqueued, which can be
 * older still — so tools that mirror an organisation-management route resolve the role here
 * instead. A membership that is absent or deactivated is refused for the same
 * reason the API rejects the request outright.
 */
export const resolveActingMember = async (
  context: Pick<BuiltinToolRuntimeContext, 'prisma' | 'actorContext' | 'channel'>,
): Promise<ActingMember> => {
  const userId = requireActingUserId(context)
  const organizationId = context.channel.organizationId
  const organization = await context.prisma.organization.findUnique({ where: { id: organizationId },
    select: { externalOrgId: true } })
  if (organization?.externalOrgId) return resolveLiveActingMember(context)
  const membership = await context.prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: { role: true, deactivatedAt: true },
  })
  const teamId = resolveRunTeamId(context)
  if (!membership || membership.deactivatedAt || !membership.role) {
    throw new Error(
      'Your access to this organisation is not active, so I cannot do this on your behalf.',
    )
  }

  return {
    actorContext: actorContextInTeam({
      ...context.actorContext,
      actor: {
        ...context.actorContext.actor,
        actorType: 'user',
        actorId: userId,
        roles: [membership.role],
      },
    }, teamId),
    isOrganizationAdmin: isAdminRole(membership.role),
    organizationId,
    role: membership.role,
    teamId,
    userId,
  }
}

/** Current UOA authority for new identity-delegated mutations; local rows only in local mode. */
export const resolveLiveActingMember = async (
  context: Pick<BuiltinToolRuntimeContext, 'prisma' | 'actorContext' | 'channel'>,
  deps?: ResolveLiveEntitlementsDeps,
): Promise<ActingMember> => {
  const userId = requireActingUserId(context)
  const organizationId = context.channel.organizationId
  const teamId = resolveRunTeamId(context)
  if (context.actorContext.tenant.organizationId !== organizationId || !isSelectedTeam(teamId)) {
    throw new Error('The requesting person has no selected team in this organisation.')
  }
  const live = await resolveRunLiveEntitlements(context.prisma, {
    organizationId, userId, actorContext: context.actorContext,
    uoaIdentity: context.actorContext.actionContext.uoaIdentity,
  }, deps)
  if (live.kind === 'local') return resolveActingMember(context)
  if (live.kind === 'denied' || !live.teamIds.includes(teamId)) {
    throw new Error('Your current organisation or team access does not allow this action.')
  }
  const derived = await prepareDerivedActorHumanAuthority(context.actorContext,
    actorContextInTeam({ ...context.actorContext,
      actor: { ...context.actorContext.actor, actorType: 'user', actorId: userId,
        roles: [live.organizationRole] } }, teamId))
  if (derived.decision.status !== 'allowed' || !derived.actorContext) {
    throw new Error('The original author must authorize this action again.')
  }
  return {
    actorContext: derived.actorContext,
    isOrganizationAdmin: isAdminRole(live.organizationRole),
    organizationId, role: live.organizationRole, teamId, userId, uoaMembershipVerified: true,
  }
}

/**
 * Owner-gated tools stay visible to everyone and explain themselves, the same
 * way the connector tools do: a member who asks gets told who can do it and
 * where, rather than watching the assistant claim it has no such capability.
 */
export const requireOrganizationAdminMember = (
  member: ActingMember,
  whatItWouldDo: string,
): void => {
  if (member.isOrganizationAdmin) return
  throw new Error(
    `Only an organisation owner or admin can ${whatItWouldDo} (your role is "${member.role}"). `
    + 'Ask an organisation owner or admin to do it or give you admin access.',
  )
}

// The knowledge-base access principal for a tool call: a delegating PA (or
// interactive user run) reads/writes with the owner's own space access; an
// autonomous agent is checked against its own channel bindings / explicit
// space grants. Shared by every knowledge-base builtin tool (comments, notes,
// search, page read, listing) so the two never drift apart.
export const buildSpaceViewerPrincipal = (
  context: Pick<BuiltinToolRuntimeContext, 'actorContext' | 'agentId'>,
): SpaceViewerPrincipal => {
  const effectiveUserId = resolveEffectiveUserId(context)
  return effectiveUserId
    ? { actorType: 'user', actorId: effectiveUserId }
    : { actorType: 'agent', actorId: context.agentId }
}

// Channels a delegated run may target: public channels plus the ones the acting
// user belongs to. The personal assistant acts as its owner, so this is also its
// reach — the same channels the owner can see, never a private channel the owner
// was not admitted to.
//
// The result carries a top-level `OR`. Never spread it into a where clause that
// adds its own `OR` — the later key silently replaces the visibility rule.
// Combine with other predicates through `AND: [buildVisibleChannelWhere(...), …]`.
//
// A soft-deleted channel (deleted itself, or with its project) is invisible to
// every caller, so the predicate excludes it rather than each reader: an
// archived-channel filter would hide it too, but `channel_list` with
// `includeArchived`, the attachment readers and the destination lookups have none.
export const buildVisibleChannelWhere = (
  organizationId: string,
  userId: string,
  /** The run's team (`resolveRunTeamId`): a public channel is public within its team. */
  teamId: string,
): Prisma.ChannelWhereInput => ({
  organizationId,
  deletedAt: null,
  AND: [channelInTeamWhere(teamId, userId), { OR: [
    { systemChannelType: null }, { systemChannelType: { not: 'client_channel' } },
  ] }],
  OR: [{ visibility: 'public' }, { members: { some: { userId } } }],
})

// The set of channels an agent run may search past conversations in. Shares
// the exact access model used for curated-memory recall, so search can never
// return a conversation outside what the agent (or its acting user) can access.
//
// DELIBERATELY STILL PA-KEYED, and it fails closed rather than open. A DM-homed
// global agent lands in `user_shared`, which intersects its own bindings (one:
// its home DM) with the person's reach — so conversation search returns
// essentially nothing for it. That is narrower than the delegation premise
// would allow, never wider, and none of the tools this phase opens
// (`agent_list`, `agent_create`, `agent_bind_channel`, `agent_trigger_create`,
// `channel_create`) reads through here. Widening it is a decision to take with
// the tools that need it, not a side effect of the identity gate.
export const resolveAccessibleChannelIds = async (
  context: BuiltinToolRuntimeContext,
): Promise<string[]> => {
  const pool = context.memoryCaptureConfig?.pool
  if (!pool) {
    throw new Error(
      'Conversation search requires a database pool in the runtime context.',
    )
  }

  const effectiveUserId = resolveEffectiveUserId(context)

  const isPersonalAssistant = context.agentKind === 'personal_assistant'

  // The personal assistant acts as its owner; without one there is nothing to
  // act as, so it sees nothing.
  if (isPersonalAssistant && !effectiveUserId) {
    return []
  }

  const mode: ScopeResolutionMode = isPersonalAssistant
    ? 'personal_assistant'
    : effectiveUserId
      ? 'user_shared'
      : 'autonomous'

  const entitlements = effectiveUserId
    ? await resolveRunLiveEntitlements(context.prisma, {
      organizationId: context.channel.organizationId,
      actorContext: context.actorContext,
      uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      userId: effectiveUserId,
    })
    : undefined
  const scopes = await resolveAccessibleScopes(
    {
      agentId: context.agentId,
      entitlements,
      mode,
      organizationId: context.channel.organizationId,
      teamId: resolveRunTeamId(context),
      userId: effectiveUserId ?? null,
    },
    pool,
  )
  if (scopes.channelIds.length === 0) return []

  // The memory scopes span every team the person or agent reaches; search stays
  // inside the run's own team (docs/standards/team-model.md).
  const inTeam = await context.prisma.channel.findMany({
    where: { id: { in: scopes.channelIds },
      AND: [channelInTeamWhere(resolveRunTeamId(context), effectiveUserId), { OR: [
      { systemChannelType: null }, { systemChannelType: { not: 'client_channel' } },
    ] }] },
    select: { id: true },
  })
  return inTeam.map((channel) => channel.id)
}
