import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  CreateTeamInvitationBodySchema,
  type AuditAction,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { AVATAR_CACHE_CONTROL, sendAvatarImage, sendAvatarNotFound } from './avatar-response.js'
import {
  fetchUoaUserAvatar,
  UoaAvatarUnavailableError,
  type UoaAvatarImage,
} from '../services/uoa-avatar.js'
import { isTeamRosterSubject } from '../services/uoa-roster-subjects.js'
import {
  addTeamMember,
  findTeamMemberCandidates,
  listTeamInvitations,
  listTeamMembers,
  removeTeamMember,
  resendTeamInvitation,
  resolveLocalUserIdsByUoaSub,
  resolveUoaRosterTeam,
  revokeTeamInvitation,
  reviewTeamInvitation,
  setTeamMemberActivation,
  updateTeamMemberRole,
  withUoaRosterSubjectAssertion,
  type UoaRosterDeps,
  type UoaRosterPage,
  type UoaRosterTeam,
} from '../services/uoa-org-roster.js'
import { uoaTeamMembershipDirectory } from '../services/uoa-team-memberships.js'
import {
  forgetRevokedInvitation,
  sendTeamInvitation,
  SupervisedInvitationRefusedError,
  supervisedInvitationRefusal,
  withInvitationSupervision,
} from '../services/supervised-team-invitation.js'
import { sendMemberManagementError } from './member-management-errors.js'
import { requireOrganizationTeam, TeamTargetSchema } from './team-target-query.js'
import type { RouteDeps } from './types.js'

/**
 * The team roster and its invitations, served straight from UnlikeOtherAI.
 * Nessie persists none of it: UOA owns human identity, membership and
 * invitations, and invitation acceptance is hosted by UOA — there is no accept
 * flow here.
 *
 * People are named by their **UOA subject** in the path. Never a local user id
 * and never an email lookup against local rows: the subject is the only stable
 * identifier, and matching on an email an IdP asserts is the documented
 * account-takeover shape.
 *
 * Their pictures are relayed here too (`/members/:uoaSub/avatar`), for the same
 * reason: UOA's member records carry an avatar URL that needs the domain-hash
 * bearer, and the user-id-keyed relay in `routes/users.ts` cannot name somebody
 * who has no local row.
 *
 * Every `/org/*` call carries a short-lived assertion of the signed-in UOA
 * subject. UOA re-resolves that person's credential epoch and membership, then
 * applies its own exact-team role/capability rules. Local organisation roles
 * cannot authorize or veto these operations: a team administrator may be an
 * ordinary organisation member, and a projected org role may be stale.
 */

const NOT_LINKED_MESSAGE =
  "This team isn't connected to UnlikeOtherAI."

const NOT_IN_TEAM_MESSAGE =
  'This person has no UnlikeOtherAI avatar in this team'

// UOA validates this against the configured, live team-role vocabulary. The
// roster's `teamRoleOptions` intentionally excludes ownership.
const TeamRoleBodySchema = z.object({
  role: z.string().trim().min(1).max(100).refine((role) => role !== 'owner'),
})


/**
 * What a relayed mutation records in the audit trail. Membership changes are
 * privileged, tenant-visible acts and were not written to it at all — the trail
 * had org/team member mutations missing while secrets and approvals were
 * covered (2026-09-05 review, F5-1). Declared per route rather than remembered
 * per handler, so a new relayed mutation cannot quietly skip it.
 */
type RelayAudit = {
  action: AuditAction
  metadata?: Record<string, unknown>
  resourceId?: string
  resourceType: string
}

const AddTeamMemberSchema = z.object({
  uoaSub: z.string().trim().min(1).max(200),
  teamRole: z.string().trim().min(1).max(100).optional(),
})

// `?team=<id>` names the team a read or a write is about (`team-target-query.ts`).
const RosterQuerySchema = TeamTargetSchema.extend({
  cursor: z.string().optional(),
  direction: z.enum(['forward', 'backward']).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  status: z.enum(['ACTIVE', 'DEACTIVATED', 'REMOVED', 'all']).optional(),
})

/** The provider team a request targets, and the local team it is. */
type TargetTeam = UoaRosterTeam & { teamId: string }

const requireTeam = async (
  deps: RouteDeps,
  actorContext: AuthorizedActionContext,
  reply: FastifyReply,
  options: { cacheableMiss?: boolean; teamId?: string } = {},
): Promise<TargetTeam | null> => {
  const organizationId = actorContext.tenant.organizationId
  if (options.teamId && !await requireOrganizationTeam(deps.prisma, reply, {
    organizationId,
    teamId: options.teamId,
  })) return null
  const teamId = options.teamId ?? actorContext.tenant.teamId ?? actorContext.actionContext.teamId
  const team = teamId ? await resolveUoaRosterTeam(deps.prisma, { organizationId, teamId }) : null
  if (!team || !teamId) {
    // The avatar relay's misses are cacheable like every other avatar relay's:
    // the browser re-asks on each mount and the answer will not change soon.
    if (options.cacheableMiss) reply.header('cache-control', AVATAR_CACHE_CONTROL)
    sendApiError(reply, 404, 'TEAM_NOT_LINKED', NOT_LINKED_MESSAGE)
    return null
  }
  return { ...team, teamId }
}

/**
 * `rosterDeps` is the injectable egress seam (pinned fetch + DNS), the same one
 * `services/uoa-org-roster.ts` takes. Production passes nothing.
 */
export const registerTeamMembersRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  rosterDeps: UoaRosterDeps = {},
): void => {
  rosterDeps = { assuranceResolver: deps.uoaAssuranceResolver, ...rosterDeps }
  const { requireActorContext } = deps

  /**
   * Run one relayed **mutation** behind the shared preconditions, in order:
   * authentication, body validation, team binding, and signed-subject relay.
   * UOA authorizes the exact target from the caller's current membership and
   * configured capabilities on every mutation. Roster *reads* go
   * through `relayPage`, which is visible to any member of the team.
   *
   * An absent or mismatched subject fails before egress. There is no backend
   * fallback and no parallel permission policy based on local org roles.
   */
  const relay = async <TResult, TBody = undefined>(
    request: FastifyRequest,
    reply: FastifyReply,
    options: { audit?: RelayAudit; parse?: () => TBody | null },
    run: (
      team: TargetTeam,
      body: TBody,
      actorContext: AuthorizedActionContext,
      subjectDeps: UoaRosterDeps,
    ) => Promise<TResult>,
  ): Promise<FastifyReply | { data: TResult }> => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const target = parseInput(TeamTargetSchema, request.query ?? {}, reply, 'query')
    if (!target) return reply
    const body = options.parse ? options.parse() : (undefined as TBody)
    if (body === null) return reply

    const team = await requireTeam(deps, actorContext, reply, { teamId: target.team })
    if (!team) return reply

    try {
      const result = await run(
        team,
        body as TBody,
        actorContext,
        await withUoaRosterSubjectAssertion(
          team,
          actorContext.actionContext.uoaIdentity,
          rosterDeps,
        ),
      )
      // A roster write makes this process forget its short-lived display
      // projections of the organisation at once: who is in it, and which
      // team each person is in.
      deps.uoaIdentityDirectory.invalidateOrganization(team.externalOrgId)
      uoaTeamMembershipDirectory.invalidateOrganization(team.externalOrgId)
      if (options.audit) {
        await emitAuditEvent(deps.prisma, {
          actorContext,
          action: options.audit.action,
          // The entry's own team column is the actor's working team; the team
          // the change was made to is named beside it.
          metadata: { ...options.audit.metadata, targetTeamId: team.teamId },
          outcome: 'success',
          resourceType: options.audit.resourceType,
          ...(options.audit.resourceId ? { resourceId: options.audit.resourceId } : {}),
        })
      }
      return createApiResponse(result)
    } catch (error) {
      if (error instanceof SupervisedInvitationRefusedError) {
        sendApiError(reply, error.refusal.status, error.refusal.code, error.refusal.message)
        return reply
      }
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
  }

  const relayPage = async <TItem, TPermissions>(
    request: FastifyRequest,
    reply: FastifyReply,
    run: (
      team: TargetTeam,
      actorContext: AuthorizedActionContext,
      subjectDeps: UoaRosterDeps,
    ) => Promise<UoaRosterPage<TItem, TPermissions>>,
  ): Promise<FastifyReply | { data: { items: TItem[]; permissions: TPermissions } }> => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(RosterQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const team = await requireTeam(deps, actorContext, reply, { teamId: query.team })
    if (!team) return reply
    try {
      const result = await run(
        team,
        actorContext,
        await withUoaRosterSubjectAssertion(team, actorContext.actionContext.uoaIdentity, rosterDeps),
      )
      return createApiResponse({ items: result.items, permissions: result.permissions }, result.meta)
    } catch (error) {
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
  }

  /**
   * The roster, with each person's local principal id attached where one
   * exists. The id is resolved org-scoped (`resolveLocalUserIdsByUoaSub`) and
   * is what lets the Members page show each person beside the agents they
   * steward, without Nessie storing any second copy of UOA's roster.
   */
  app.get('/api/team/members', async (request, reply) =>
    relayPage(request, reply, async (team, actorContext, subjectDeps) => {
      const page = await listTeamMembers(team, RosterQuerySchema.parse(request.query), subjectDeps)
      const localIdBySub = await resolveLocalUserIdsByUoaSub(
        deps.prisma,
        actorContext.tenant.organizationId,
        page.items.map((member) => member.uoaSub),
      )
      return {
        ...page,
        items: page.items.map((member) => {
          const userId = localIdBySub.get(member.uoaSub)
          return userId ? { ...member, userId } : member
        }),
      }
    }))

  app.get('/api/team/members/candidates', async (request, reply) =>
    relayPage(request, reply, async (team, _actorContext, subjectDeps) => {
      const query = RosterQuerySchema.parse(request.query)
      return findTeamMemberCandidates(team, { ...query, q: query.q ?? '' }, subjectDeps)
    }))

  app.post('/api/team/members', async (request, reply) =>
    relay(
      request,
      reply,
      {
        audit: {
          action: 'team.member_added',
          resourceType: 'team_member',
          ...(typeof (request.body as { uoaSub?: unknown } | undefined)?.uoaSub === 'string'
            ? { resourceId: (request.body as { uoaSub: string }).uoaSub }
            : {}),
        },
        parse: () => parseInput(AddTeamMemberSchema, request.body, reply),
      },
      async (team, body, _actorContext, subjectDeps) => {
        await addTeamMember(team, body, subjectDeps)
        return { ok: true }
      },
    ))

  /**
   * The picture UOA holds for one person in this team's roster. Same
   * entitlement as the roster read itself — a roster row is only a UOA subject,
   * so `GET /api/users/:userId/avatar` (keyed by a Nessie user id) cannot serve
   * people who have no local row.
   *
   * The roster-membership check is load-bearing, not a formality: UOA's
   * `/domain/users/:sub/avatar` answers for **any** subject the domain hash can
   * see, so relaying without it would hand any member the picture of anybody in
   * the whole UOA domain, one guessed subject at a time. It reuses the roster
   * read the Members page is served from, briefly cached per team.
   */
  app.get<{ Params: { uoaSub: string } }>(
    '/api/team/members/:uoaSub/avatar',
    async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply

      const team = await requireTeam(deps, actorContext, reply, {
        cacheableMiss: true,
      })
      if (!team) return reply

      const { uoaSub } = request.params
      let image: UoaAvatarImage | null = null
      try {
        if (!(await isTeamRosterSubject(team, uoaSub, rosterDeps))) {
          // Deliberately the same answer as "this person has no picture": a
          // caller learns nothing about subjects outside their team.
          return sendAvatarNotFound(reply, NOT_IN_TEAM_MESSAGE)
        }
        image = await fetchUoaUserAvatar(uoaSub, rosterDeps)
      } catch (error) {
        if (sendMemberManagementError(request, reply, error, 'team')) return reply
        if (error instanceof UoaAvatarUnavailableError) {
          request.log.warn({ err: error }, 'uoa team member avatar relay failed')
          sendApiError(
            reply,
            502,
            'UOA_AVATAR_UNAVAILABLE',
            'The UnlikeOtherAI avatar service is temporarily unavailable',
          )
          return reply
        }
        throw error
      }

      if (!image) {
        return sendAvatarNotFound(reply, NOT_IN_TEAM_MESSAGE)
      }
      return sendAvatarImage(reply, image)
    },
  )

  app.put<{ Params: { uoaSub: string } }>(
    '/api/team/members/:uoaSub/role',
    async (request, reply) =>
      relay(
        request,
        reply,
        {
          audit: {
            action: 'user.role_changed',
            resourceId: request.params.uoaSub,
            resourceType: 'team_member',
          },
          parse: () => parseInput(TeamRoleBodySchema, request.body, reply),
        },
        async (team, body, _actorContext, subjectDeps) => {
          await updateTeamMemberRole(team, request.params.uoaSub, body.role, subjectDeps)
          return { ok: true }
        },
      ),
  )

  app.delete<{ Params: { uoaSub: string } }>(
    '/api/team/members/:uoaSub',
    async (request, reply) =>
      relay(request, reply, {
        audit: {
          action: 'team.member_removed',
          resourceId: request.params.uoaSub,
          resourceType: 'team_member',
        },
      }, async (team, _body, _actorContext, subjectDeps) => {
        await removeTeamMember(team, request.params.uoaSub, subjectDeps)
        return { ok: true }
      }),
  )

  for (const action of ['deactivate', 'reactivate'] as const) {
    app.post<{ Params: { uoaSub: string } }>(
      `/api/team/members/:uoaSub/${action}`,
      async (request, reply) =>
        relay(request, reply, {
          audit: {
            action: 'user.updated',
            metadata: { activation: action, scope: 'organization' },
            resourceId: request.params.uoaSub,
            resourceType: 'team_member',
          },
        }, async (team, _body, _actorContext, subjectDeps) => {
          await setTeamMemberActivation(
            team,
            request.params.uoaSub,
            action,
            subjectDeps,
          )
          return { ok: true }
        }),
    )
  }

  // UOA's separate actionable feed carries its own live visibility verdict.
  // Nessie's marker on an invitation sent as supervised rides beside it, for the team's admins.
  app.get('/api/team/invitations', async (request, reply) =>
    relayPage(request, reply, async (team, actorContext, subjectDeps) => {
      const page = await listTeamInvitations(team, RosterQuerySchema.parse(request.query), subjectDeps)
      return { ...page, items: await withInvitationSupervision(deps.prisma, team.teamId, actorContext, page.items) }
    }))

  app.post('/api/team/invitations', async (request, reply) =>
    relay(
      request,
      reply,
      {
        audit: {
          action: 'organization.member_invited',
          metadata: { scope: 'team', supervised: Boolean((request.body as { supervision?: unknown })?.supervision) },
          resourceType: 'team_invitation',
        },
        // A supervised invitation's refusals come before the relay asks UOA for anything.
        parse: () => {
          const body = parseInput(CreateTeamInvitationBodySchema, request.body, reply)
          const actorContext = body ? requireActorContext(request, reply) : null
          const refusal = body && actorContext ? supervisedInvitationRefusal(actorContext, body) : null
          if (refusal) sendApiError(reply, refusal.status, refusal.code, refusal.message)
          return refusal ? null : body
        },
      },
      async (team, body, actorContext, subjectDeps) => sendTeamInvitation(deps.prisma,
        { ...team, organizationId: actorContext.tenant.organizationId }, body, actorContext, subjectDeps),
    ))

  app.post<{ Params: { inviteId: string } }>(
    '/api/team/invitations/:inviteId/resend',
    async (request, reply) =>
      relay(request, reply, {}, async (team, _body, _actorContext, subjectDeps) => {
        await resendTeamInvitation(team, request.params.inviteId, subjectDeps)
        return { ok: true }
      }),
  )

  /**
   * Withdraw an invitation that was already sent. Revoking twice succeeds —
   * UOA's delete is idempotent — but an invitation that has already been
   * accepted answers `409 INVITATION_ALREADY_ACCEPTED`: that person is a member
   * now, and removing them is a different decision.
   */
  app.post<{ Params: { inviteId: string } }>(
    '/api/team/invitations/:inviteId/revoke',
    async (request, reply) =>
      relay(request, reply, {
        audit: {
          action: 'organization.member_invitation_revoked',
          metadata: { scope: 'team' },
          resourceId: request.params.inviteId,
          resourceType: 'team_invitation',
        },
      }, async (team, _body, actorContext, subjectDeps) => {
        await revokeTeamInvitation(team, request.params.inviteId, subjectDeps)
        await forgetRevokedInvitation(deps.prisma, { ...team, organizationId: actorContext.tenant.organizationId },
          request.params.inviteId, actorContext.actor.actorId)
        return { ok: true }
      }),
  )

  // approve sends the invitation email; deny is the review verb for an invite
  // that was never sent. Withdrawing a sent one is `/revoke`, above.
  for (const action of ['approve', 'deny'] as const) {
    app.post<{ Params: { inviteId: string } }>(
      `/api/team/invitations/:inviteId/${action}`,
      async (request, reply) =>
        relay(request, reply, {
          audit: {
            action: 'organization.member_invitation_reviewed',
            metadata: { decision: action, scope: 'team' },
            resourceId: request.params.inviteId,
            resourceType: 'team_invitation',
          },
        }, async (team, _body, _actorContext, subjectDeps) => {
          await reviewTeamInvitation(
            team,
            request.params.inviteId,
            action,
            subjectDeps,
          )
          return { ok: true }
        }),
    )
  }
}
