import type { Prisma } from '@prisma/client'
import { visibleKnowledgeSpaceWhere } from './knowledge-space-visibility.js'
import { clientsConversationStillPaused } from './user-alert-client-visibility.js'
import {
  alertTeamIds,
  authorityMatchesAlertReader,
  alertProjectIds,
  alertTaskSetIds,
  emptyAlertAudience,
  localOrganizationMemberWhere,
  organizationAdminRecipientWhere,
  type UserAlertVisibilityInput,
} from './user-alert-authority.js'
import {
  approvalInTeamWhere,
  channelInTeamWhere,
  knowledgeSpaceInTeamWhere,
  NO_SELECTED_TEAM_ID,
  taskInTeamWhere,
  workflowInstallationInTeamWhere,
} from './team-scope.js'

export type { UserAlertCurrentAuthority, UserAlertTeamProductScope } from './user-alert-authority.js'
export { CLIENTS_ATTENTION_PAUSE_REASONS } from './user-alert-client-visibility.js'

const TERMINAL_TASK_STATUSES = ['done', 'cancelled'] as const

/**
 * A durable alert row is not proof that its recipient can still see its
 * source. Every list, count, read, and delivery caller uses this predicate so
 * revoked access and superseded work leave no stale attention behind.
 */
export const visibleUserAlertWhere = (input: UserAlertVisibilityInput & {
  /**
   * The reader's selected team. A mention, an assigned ticket or a workflow
   * approval of another team is not in this team's inbox. Absent only for the
   * device badge, which counts across the person's teams and shows no content.
   * A document alert (published, shared) needs the team in every case: it
   * surfaces only for a space in it (docs/standards/team-model.md).
   */
  teamId?: string
}): Prisma.UserAlertWhereInput => {
  const visibleTeamIds = alertTeamIds(input)
  const visibleProjectIds = alertProjectIds(input)
  const visibleTaskSetIds = alertTaskSetIds(input)
  const hasTeamProductScope = input.teamProductScopes !== undefined
    || input.currentAuthority?.teamProductScopes !== undefined
  const visibleBudgetScopes: Prisma.BudgetAlertWhereInput[] | undefined = visibleTeamIds
    ? [
        { scopeType: 'organization' as const, scopeId: input.organizationId },
        ...visibleTeamIds.map((teamId) => ({ scopeType: 'team' as const, scopeId: teamId })),
        ...(visibleProjectIds.length > 0
          ? [{ scopeType: 'project' as const, scopeId: { in: [...visibleProjectIds] } }]
          : []),
      ]
    : undefined
  return ({
  ...(authorityMatchesAlertReader(input) ? {} : { AND: [emptyAlertAudience] }),
  organizationId: input.organizationId,
  userId: input.userId,
  ...(input.currentAuthority ? {} : { user: localOrganizationMemberWhere(input.organizationId) }),
  OR: [
    {
      kind: 'task_set_health',
      taskSet: { is: {
        organizationId: input.organizationId, ownerUserId: input.userId,
        ...(hasTeamProductScope ? { id: { in: [...visibleTaskSetIds] } } : {}),
        OR: [{ status: 'blocked' }, { status: 'waiting', offlineSince: { not: null } }, { deliveryStatus: 'blocked' }],
      } },
    },
    {
      // A mention surfaces while its recipient can read the room: as a member,
      // or — for an open channel (public, not a DM, not a system conversation)
      // — as any current member of the organisation, which the outer clause
      // establishes from local membership or fresh UOA admission. A private channel's alert to a non-member never
      // surfaces, even if one were written.
      kind: 'mention',
      channel: {
        is: {
          organizationId: input.organizationId,
          AND: [
            ...(input.teamId
              ? [channelInTeamWhere(input.teamId)]
              : input.currentAuthority
                ? [{ OR: (visibleTeamIds ?? []).map((teamId) => channelInTeamWhere(teamId)) }]
                : []),
            { OR: [
              { members: { some: { userId: input.userId } } },
              {
                deletedAt: null,
                systemChannelType: null,
                type: { not: 'dm' },
                visibility: 'public',
              },
            ] },
          ],
        },
      },
    },
    {
      kind: 'task_assigned',
      task: {
        is: {
          ...(input.teamId
            ? { AND: [taskInTeamWhere(input.teamId)] }
            : input.currentAuthority
              ? { AND: [{ OR: input.currentAuthority.localTeamIds.map(taskInTeamWhere) }] }
              : {}),
          archivedAt: null,
          assigneeUserId: input.userId,
          organizationId: input.organizationId,
          status: { notIn: [...TERMINAL_TASK_STATUSES] },
          project: { is: { members: { some: { userId: input.userId } } } },
        },
      },
    },
    {
      // A schedule that stopped. Revalidated against the trigger's live health
      // exactly as the other kinds revalidate their resource: once somebody
      // repairs it the alert stops surfacing, the same way a completed task's
      // does. Deletion is handled by the FK cascade, and the outer clause
      // scopes the recipient to an active local membership or matching live UOA audience of the alert's
      // organisation.
      kind: 'trigger_health',
      trigger: {
        is: {
          status: { in: ['error', 'needs_reauthorization'] },
          ...(visibleTeamIds ? { OR: visibleTeamIds.flatMap((teamId) => [
            { agent: { is: { teamId } } },
            { targetChannel: { is: channelInTeamWhere(teamId) } },
            { workflowInstallation: { is: workflowInstallationInTeamWhere(teamId) } },
            { scopeProject: { is: { OR: [{ teamId }, { teamId: null, teams: { some: { id: teamId } } }] } } },
          ]) } : {}),
        },
      },
    },
    {
      // A ticket trigger an agent set up for this person, whose machine access
      // is still to be set up by the machines' owner. It surfaces while the
      // trigger's agent is live, no standing policy for it is being prepared or
      // live yet — once the owner sets machine access up the item stops
      // surfacing, as trigger_health does once its trigger is repaired — and
      // the person can still open the trigger: the Triggers routes are an
      // organisation owner's, so a demoted owner keeps no doorway into it.
      // Deletion cascades the row away.
      kind: 'trigger_machine_access',
      AND: [
        {
          trigger: {
            is: {
              agent: { is: { deletedAt: null } },
              standingPolicies: { none: { status: { in: ['preparing', 'live'] } } },
              type: 'ticket_changed',
              ...(visibleTeamIds ? { OR: visibleTeamIds.flatMap((teamId) => [
                { agent: { is: { teamId } } },
                { targetChannel: { is: channelInTeamWhere(teamId) } },
                { workflowInstallation: { is: workflowInstallationInTeamWhere(teamId) } },
              ]) } : {}),
            },
          },
        },
        organizationAdminRecipientWhere(input),
      ],
    },
    {
      // A budget crossed its warn threshold or first stopped work this period.
      // Budgets and the Usage and limits page they are changed on are an
      // organisation owner's, so the row surfaces while its recipient still is
      // one: a demoted owner keeps no doorway to a page that refuses them. The
      // marker it reports is this organisation's; deleting the marker cascades
      // the row away.
      kind: 'budget_alert',
      AND: [
        { budgetAlert: { is: {
          organizationId: input.organizationId,
          ...(visibleBudgetScopes ? { OR: visibleBudgetScopes } : {}),
        } } },
        organizationAdminRecipientWhere(input),
      ],
    },
    {
      // DeepCRM added tools, or moved one to explicit, that wait for an owner's
      // grant. Granting is an organisation owner's (the Access tab's explicit
      // rows), so the row surfaces while its recipient still is one, and while
      // the team it names is still on DeepCRM: a team that left DeepCRM has no
      // tools to grant. Deleting the team cascades the row away.
      kind: 'deep_crm_tools_changed',
      AND: [
        {
          productTeamEnablement: {
            is: {
              enabled: true, organizationId: input.organizationId, productSlug: 'deep-crm',
              ...(visibleTeamIds ? { teamId: { in: [...visibleTeamIds] } } : {}),
            },
          },
        },
        organizationAdminRecipientWhere(input),
      ],
    },
    {
      // The person a team's DeepCRM list is kept up to date as can no longer be
      // signed as. Revalidated against the team's live sync health exactly as
      // trigger_health revalidates its trigger: the moment somebody presses
      // Sync as me, the bell item stops surfacing without anything having to
      // remember to delete it. An owner's, for the reason above.
      kind: 'deep_crm_sync_health',
      AND: [
        {
          productTeamEnablement: {
            is: {
              enabled: true,
              organizationId: input.organizationId,
              productSlug: 'deep-crm',
              ...(visibleTeamIds ? { teamId: { in: [...visibleTeamIds] } } : {}),
              metadata: { path: ['sync', 'health'], equals: 'needs_reauthorization' },
            },
          },
        },
        organizationAdminRecipientWhere(input),
      ],
    },
    {
      // An automatic-membership rule that stopped granting. Revalidated against
      // the rule's live health exactly as trigger_health revalidates its
      // trigger: the moment an administrator re-authorizes it, the bell item
      // stops surfacing without anything having to remember to delete it.
      kind: 'automatic_membership_health',
      AND: [
        {
          automaticMembershipRule: {
            is: {
              healthState: 'needs_reauthorization',
              ...(visibleTeamIds ? { teamId: { in: [...visibleTeamIds] } } : {}),
            },
          },
        },
        // Repair permission is live, not something the alert remembered when
        // it was created. A demoted administrator must not retain a durable
        // doorway into a rule they can no longer re-authorize.
        organizationAdminRecipientWhere(input),
      ],
    },
    {
      // A project board's source that stopped syncing. Revalidated against the
      // source's live health exactly as trigger_health revalidates its trigger:
      // the moment somebody reconnects, resumes or re-maps it, the bell item
      // stops surfacing without anything having to remember to delete it.
      // `paused` is deliberately absent — a person pausing a source is not a
      // fault, and does not ring a bell.
      kind: 'board_source_health',
      boardSource: {
        is: {
          healthState: {
            in: ['needs_reauthorization', 'owner_inactive', 'misconfigured', 'error'],
          },
          ...(visibleTeamIds ? { project: { is: { OR: visibleTeamIds.flatMap((teamId) => [
            { teamId }, { teamId: null, teams: { some: { id: teamId } } },
          ]) } } } : {}),
        },
      },
    },
    {
      // An agent waiting on this person. Revalidated against the request's live
      // status exactly as trigger_health revalidates its trigger: once the
      // person approves, rejects, or it expires, the bell item stops surfacing
      // without anything having to remember to delete it. Owners and admins
      // are rung in every team, so the bell shows it only in the approval's
      // own team (`approvalInTeamWhere`), as the approvals list does.
      kind: 'approval_requested',
      approvalRequest: {
        is: { status: 'pending', ...(visibleTeamIds
          ? { OR: visibleTeamIds.map((teamId) => approvalInTeamWhere(teamId)) }
          : {}) },
      },
    },
    {
      // Workflow failures only remain visible while the run is still failed
      // and the recipient can still read its installation. This mirrors the
      // run route's channel entitlement without trusting the alert row's
      // original audience after membership changes.
      kind: 'workflow_run_failed',
      AND: [
        { workflowRun: { is: {
          status: 'failed',
          ...(visibleTeamIds ? { installation: { is: {
            OR: visibleTeamIds.map((teamId) => workflowInstallationInTeamWhere(teamId)),
          } } } : {}),
        } } },
        {
          OR: [
            organizationAdminRecipientWhere(input),
            {
              workflowRun: {
                is: {
                  installation: {
                    is: { channelId: null },
                  },
                },
              },
            },
            {
              workflowRun: {
                is: {
                  installation: {
                    is: {
                      ...(input.teamId
                        ? workflowInstallationInTeamWhere(input.teamId)
                        : input.currentAuthority
                          ? { OR: (visibleTeamIds ?? []).map((teamId) => workflowInstallationInTeamWhere(teamId)) }
                          : {}),
                      channel: {
                        is: {
                          OR: [
                            { visibility: 'public' },
                            { members: { some: { userId: input.userId } } },
                          ],
                        },
                      },
                    },
                  },
                },
              },
            },
          ],
        },
      ],
    },
    {
      // The foreign key cascade removes this row on deletion, while this
      // relation check keeps a concurrent source deletion from leaking a stale
      // bell item through a read/count/write query.
      kind: 'call_missed',
      call: { is: {
        ...(input.teamId ? { channel: { is: channelInTeamWhere(input.teamId) } }
          : input.currentAuthority ? { OR: (visibleTeamIds ?? []).map((teamId) => ({
            channel: { is: channelInTeamWhere(teamId) },
          })) } : {}),
      } },
    },
    {
      // Invitations live in UOA, so there is no local relation to revalidate.
      // Every verified /org/me read at login and token rotation reconciles
      // these rows, and acceptance deletes one immediately. The outer user
      // scope still requires an active local member or a matching current UOA audience in whichever
      // organisation currently owns the recipient's bell.
      kind: 'team_invitation',
      ...(input.teamId && input.currentAuthority
        ? input.currentAuthority.selectedExternalTeamId
          ? { metadata: { path: ['teamId'], equals: input.currentAuthority.selectedExternalTeamId } }
          : { userId: { in: [] } }
        : input.currentAuthority
          ? { OR: input.currentAuthority.teamIds.map((teamId) => ({
            metadata: { path: ['teamId'], equals: teamId },
          })) }
          : {}),
    },
    {
      kind: 'knowledge_published',
      knowledgePage: {
        is: {
          deletedAt: null,
          organizationId: input.organizationId,
          status: 'published',
          space: {
            is: input.teamId
              ? visibleKnowledgeSpaceWhere({ ...input, teamId: input.teamId })
              : input.currentAuthority
                ? { OR: input.currentAuthority.localTeamIds.map((teamId) =>
                  visibleKnowledgeSpaceWhere({ ...input, teamId })) }
                : visibleKnowledgeSpaceWhere({ ...input, teamId: NO_SELECTED_TEAM_ID }),
          },
        },
      },
    },
    {
      // Somebody handed this person one of their own documents. Revalidated
      // against the live share row rather than against the space: the whole
      // point of a page share is that the recipient cannot read the space it
      // lives in, so `visibleKnowledgeSpaceWhere` would refuse every one of
      // these. Revoking the share — or archiving the page — stops the bell row
      // surfacing on the next read, with nothing to remember to delete.
      kind: 'knowledge_shared',
      knowledgePage: {
        is: {
          deletedAt: null,
          organizationId: input.organizationId,
          status: { not: 'archived' },
          shares: { some: { granteeUserId: input.userId } },
          // A share never reaches across teams.
          space: { is: input.teamId
            ? knowledgeSpaceInTeamWhere(input.teamId)
            : input.currentAuthority
              ? { OR: (visibleTeamIds ?? []).map((teamId) => knowledgeSpaceInTeamWhere(teamId)) }
              : knowledgeSpaceInTeamWhere(NO_SELECTED_TEAM_ID) },
        },
      },
    },
    {
      // A Clients channel that needs reconnecting, or a conversation an agent
      // handed over or stopped answering. It surfaces while its recipient
      // still holds a grant on the channel, the channel is not disconnected,
      // and the cause still stands: the channel still needs reconnecting, or
      // the conversation is still paused for the reason the alert names with
      // nobody assigned. Reconnecting, taking the conversation over or
      // resuming automatic replies stops it surfacing with nothing to delete;
      // deleting the channel or the conversation cascades the row away.
      kind: 'clients_attention',
      commsEndpoint: {
        is: {
          organizationId: input.organizationId,
          status: { not: 'disconnected' },
          grants: { some: { userId: input.userId } },
          ...(visibleTeamIds ? { teamId: { in: [...visibleTeamIds] } } : {}),
        },
      },
      OR: [
        {
          commsConversationId: null,
          commsEndpoint: { is: { syncHealthCode: 'provider_needs_reauthorization' } },
        },
        clientsConversationStillPaused('agent_needs_help'),
        clientsConversationStillPaused('auto_replies_paused'),
      ],
    },
    {
      // Local inference is a private machine capability, not organisation
      // telemetry. The linked host proves both the exact recipient and the
      // recovery scope on every bell read; an old row cannot outlive a
      // custody transfer or be displayed to an administrator who merely has
      // broad organisation access. A deliberate pause is not a fault and is
      // excluded by the writer, while a repaired host clears healthReason and
      // makes this alert disappear without a second delete path.
      kind: 'local_inference_health',
      localInferenceHost: {
        is: {
          custodianUserId: input.userId,
          healthReason: { not: null },
          organizationId: input.organizationId,
          revokedAt: null,
        },
      },
    },
    {
      // The Agent Store (docs/plans/2026-10-05-agent-store/03-architecture.md
      // → "Alerts and audit"). A public submission waiting is every
      // super-admin's while it waits: the first decision stops it surfacing on
      // every reviewer's bell, and somebody who is no longer a super-admin
      // keeps no doorway into the queue. A reviewer's decision or a removal is
      // for the people behind the listing, in the listing's own team — a
      // draft and a manager's view are that team's content. Deleting the
      // listing deletes its versions and, by cascade, the row.
      kind: 'agent_store',
      OR: [
        {
          metadata: { path: ['reason'], equals: 'submitted' },
          user: { superAdmin: true },
          agentListingVersion: { is: { status: 'in_review' } },
        },
        {
          NOT: { metadata: { path: ['reason'], equals: 'submitted' } },
          agentListingVersion: {
            is: {
              listing: {
                is: {
                  organizationId: input.organizationId,
                  ...(visibleTeamIds ? { teamId: { in: [...visibleTeamIds] } } : {}),
                },
              },
            },
          },
        },
      ],
    },
    {
      // A number application's decision, for the person who submitted it, while they can still open Phone
      // numbers: an organisation owner or admin. Applications are the organisation's, not a team's, so no team
      // narrows it. Deleting the application deletes the row.
      kind: 'sms_application_decision',
      AND: [
        { smsApplication: { is: { business: { is: { organizationId: input.organizationId } } } } },
        organizationAdminRecipientWhere(input),
      ],
    },
    {
      // Customer billing is a UOA authority. These rows remain visible only
      // to their recipient in the exact team currently selected.
      kind: { in: ['billing_attention', 'billing_funding_request'] },
      billingTeamId: input.teamId ?? NO_SELECTED_TEAM_ID,
      billingTeam: {
        is: {
          members: { some: { userId: input.userId } },
          project: { is: { organizationId: input.organizationId } },
        },
      },
    },
  ],
  })
}
