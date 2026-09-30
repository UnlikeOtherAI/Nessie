import type { Prisma } from '@prisma/client'
import { visibleKnowledgeSpaceWhere } from './knowledge-space-visibility.js'
import { assertAuthControlAdmission, type AdmittedAuthControl } from './auth-control-admission.js'
import { requireAdmittedTeamScope, TeamScopeError } from './team-data-scope.js'

const TERMINAL_TASK_STATUSES = ['done', 'cancelled'] as const

/**
 * The pause each conversation reason of a `clients_attention` alert stands
 * for, as `CommsConversation.automationPausedReason` records it: an agent's
 * handover is `agent`; a reply limit or a grantor who no longer manages the
 * channel is `limit` or `authority`. A person's own takeover (`person`)
 * alerts nobody. The writer and the bell read this one table.
 */
export const CLIENTS_ATTENTION_PAUSE_REASONS = {
  agent_needs_help: ['agent'],
  auto_replies_paused: ['limit', 'authority'],
} as const satisfies Record<'agent_needs_help' | 'auto_replies_paused', readonly string[]>

/** A conversation still paused for `reason`'s pause, with nobody assigned. */
const clientsConversationStillPaused = (
  reason: keyof typeof CLIENTS_ATTENTION_PAUSE_REASONS,
): Prisma.UserAlertWhereInput => ({
  metadata: { path: ['reason'], equals: reason },
  commsConversation: {
    is: {
      assignedUserId: null,
      automationPausedAt: { not: null },
      automationPausedReason: { in: [...CLIENTS_ATTENTION_PAUSE_REASONS[reason]] },
    },
  },
})

/**
 * A durable alert row is not proof that its recipient can still see its
 * source. Every list, count, read, and delivery caller uses this predicate so
 * revoked access and superseded work leave no stale attention behind.
 */
export const visibleUserAlertWhere = (input: {
  organizationId: string
  userId: string
  /** Fresh recipient-owned live role; never an author's proof for another user. */
  authority?: AdmittedAuthControl
}): Prisma.UserAlertWhereInput => {
  const scope = requireAdmittedTeamScope()
  if (scope.organizationId !== input.organizationId || scope.principalId !== input.userId || scope.principalKind !== 'user') {
    throw new TeamScopeError('Alert visibility requires the original recipient admission.')
  }
  if (input.authority) {
    assertAuthControlAdmission(input.authority)
    if (input.authority.kind !== 'interactive_session') throw new TeamScopeError('A recipient session role is required.')
    for (const field of ['organizationId', 'teamId', 'principalId', 'subjectVersion', 'authorityRef', 'authorityFence',
      'externalOrganizationId', 'externalTeamId'] as const) {
      if (input.authority[field] !== scope[field]) throw new TeamScopeError('Alert role proof does not match its recipient admission.')
    }
  }
  const administrator: Prisma.UserAlertWhereInput = ['owner', 'admin'].includes(input.authority?.uoaOrganizationRole ?? '')
    ? {} : { id: { in: [] } }
  return {
    organizationId: input.organizationId,
    teamId: scope.teamId,
    userId: input.userId,
    OR: [
      {
        kind: 'task_set_health',
        taskSet: { is: {
          organizationId: input.organizationId, ownerUserId: input.userId,
          OR: [{ status: 'blocked' }, { status: 'waiting', offlineSince: { not: null } }, { deliveryStatus: 'blocked' }],
        } },
      },
      {
        // A mention surfaces while its recipient can read the room: as a member,
        // or — for an open channel (public, not a DM, not a system conversation)
        // — as an admitted member of this real team. A private channel's alert to a non-member never
        // surfaces, even if one were written.
        kind: 'mention',
        channel: {
          is: {
            organizationId: input.organizationId,
            OR: [
              { members: { some: { userId: input.userId } } },
              {
                deletedAt: null,
                systemChannelType: null,
                type: { not: 'dm' },
                visibility: 'public',
              },
            ],
          },
        },
      },
      {
        kind: 'task_assigned',
        task: {
          is: {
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
        // already requires the original freshly admitted recipient/team.
        kind: 'trigger_health',
        trigger: {
          is: { status: { in: ['error', 'needs_reauthorization'] } },
        },
      },
      {
        // A ticket trigger an agent set up for this person, whose machine access
        // is still to be set up by the machines' owner. It surfaces while the
        // trigger's agent is live, no standing policy for it is being prepared or
        // live yet — once the owner sets machine access up the item stops
        // surfacing, as trigger_health does once its trigger is repaired — and
        // the person can still open the trigger: the Triggers routes are an
        // organisation administrator's, so a demoted administrator loses that doorway.
        // Deletion cascades the row away.
        kind: 'trigger_machine_access',
        AND: [
          {
            trigger: {
              is: {
                agent: { is: { deletedAt: null } },
                standingPolicies: { none: { status: { in: ['preparing', 'live'] } } },
                type: 'ticket_changed',
              },
            },
          },
          administrator,
        ],
      },
      {
        // A budget crossed its warn threshold or first stopped work this period.
        // Owners and admins manage budgets on Usage and limits. The recipient's
        // own fresh role must still permit that doorway. Deleting the marker
        // cascades the row away.
        kind: 'budget_alert',
        AND: [
          { budgetAlert: { is: { organizationId: input.organizationId } } },
          administrator,
        ],
      },
      {
        // DeepCRM added tools, or moved one to explicit, that wait for an administrator's
        // grant. Granting is an organisation administrator's (the Access tab's explicit
        // rows), so the row surfaces while its recipient still is one, and while
        // the team it names is still on DeepCRM: a team that left DeepCRM has no
        // tools to grant. Deleting the team cascades the row away.
        kind: 'deep_crm_tools_changed',
        AND: [
          {
            productTeamEnablement: {
              is: { enabled: true, organizationId: input.organizationId, productSlug: 'deep-crm' },
            },
          },
          administrator,
        ],
      },
      {
        // The person a team's DeepCRM list is kept up to date as can no longer be
        // signed as. Revalidated against the team's live sync health exactly as
        // trigger_health revalidates its trigger: the moment somebody presses
        // Sync as me, the bell item stops surfacing without anything having to
        // remember to delete it. An administrator's, for the reason above.
        kind: 'deep_crm_sync_health',
        AND: [
          {
            productTeamEnablement: {
              is: {
                enabled: true,
                organizationId: input.organizationId,
                productSlug: 'deep-crm',
                metadata: { path: ['sync', 'health'], equals: 'needs_reauthorization' },
              },
            },
          },
          administrator,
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
              is: { healthState: 'needs_reauthorization' },
            },
          },
          // Repair permission is live, not something the alert remembered when
          // it was created. A demoted administrator must not retain a durable
          // doorway into a rule they can no longer re-authorize.
          administrator,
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
          },
        },
      },
      {
        // An agent waiting on this person. Revalidated against the request's live
        // status exactly as trigger_health revalidates its trigger: once the
        // person approves, rejects, or it expires, the bell item stops surfacing
        // without anything having to remember to delete it.
        kind: 'approval_requested',
        approvalRequest: { is: { status: 'pending' } },
      },
      {
        // Workflow failures only remain visible while the run is still failed
        // and the recipient can still read its installation. This mirrors the
        // run route's channel entitlement without trusting the alert row's
        // original audience after membership changes.
        kind: 'workflow_run_failed',
        AND: [
          { workflowRun: { is: { status: 'failed' } } },
          {
            OR: [
              administrator,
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
        call: { is: {} },
      },
      {
        // Invitations live in UOA, so there is no local relation to revalidate.
        // Every verified /org/me read at login and token rotation reconciles
        // these rows, and acceptance deletes one immediately. The outer predicate
        // requires the recipient's fresh original real-team admission.
        kind: 'team_invitation',
      },
      {
        kind: 'knowledge_published',
        knowledgePage: {
          is: {
            deletedAt: null,
            organizationId: input.organizationId,
            status: 'published',
            space: {
              is: visibleKnowledgeSpaceWhere(input),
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
    ],
  }
}
