import { Prisma } from '@prisma/client'
import {
  alertReaderWhere,
  alertAdministratorWhere,
  filterAlertArmsByKinds,
  type UserAlertVisibilityInput,
} from './user-alert-authority.js'
import { readerAlertsWhere } from './user-alert-bounds.js'
import { visibleTriggerWhere } from './trigger-visibility.js'
import { visibleKnowledgeSpaceWhere } from './knowledge-space-visibility.js'
import { alertTeamBoundaryWhere } from './user-alert-team.js'
import { billingAlertVisibility } from './user-alert-billing.js'
import { clientsAttentionAlertVisibility } from './user-alert-clients.js'
import { calendarShiftAlertVisibility } from './user-alert-calendar.js'
import { connectionHealthAlertVisibility } from './user-alert-connection-health.js'
import { agentModelHealthAlertVisibility } from './user-alert-agent-model.js'
import {
  approvalInTeamWhere,
  channelInTeamWhere,
  knowledgeSpaceInTeamWhere,
  NO_SELECTED_TEAM_ID,
  projectInTeamWhere,
  taskInTeamWhere,
  teamScopeViewer,
} from './team-scope.js'

const TERMINAL_TASK_STATUSES = ['done', 'cancelled'] as const

export const resolveFinanceComplianceAlertRoute = (metadata: unknown): string | null => {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const record = metadata as Record<string, unknown>
  if (record.source !== 'finance_compliance') return null
  const entityId = typeof record.entityId === 'string' && record.entityId.trim() ? record.entityId.trim() : null
  return entityId ? `/finance/live/compliance?entityId=${encodeURIComponent(entityId)}` : '/finance/live/compliance'
}

const financeComplianceAlertWhere = (input: UserAlertVisibilityInput): Prisma.UserAlertWhereInput => ({
  taskId: null,
  AND: [
    { metadata: { path: ['source'], equals: 'finance_compliance' } },
    ...(input.teamId
      ? [
          { metadata: { path: ['teamId'], equals: input.teamId } },
          ...(input.currentAuthority
            ? []
            : [{ user: { id: input.userId, teamMembers: { some: { teamId: input.teamId } } } }]),
        ]
      : [
          { metadata: { path: ['teamId'], not: Prisma.AnyNull } },
          ...(input.currentAuthority
            ? []
            : [{ user: { id: input.userId, teamMembers: {
                some: { team: { project: { organizationId: input.organizationId } } },
              } } }]),
        ]),
  ],
})

/**
 * A durable alert row is not proof that its recipient can still see its
 * source. Every list, count, read, and delivery caller uses this predicate so
 * revoked access and superseded work leave no stale attention behind.
 *
 * Every arm's relation filter names a tenant — the resource's own
 * organisation, or the reader's own alerts where it has none
 * (`readerAlertsWhere`) — so no arm asks about another organisation's rows.
 */
export const visibleUserAlertWhere = (input: UserAlertVisibilityInput): Prisma.UserAlertWhereInput => {
  const scopeViewer = teamScopeViewer(input.userId, input.viewerIsGuest)
  const kindArms = filterAlertArmsByKinds([
    {
      kind: 'task_set_health',
      taskSet: { is: {
        organizationId: input.organizationId, ownerUserId: input.userId,
        OR: [{ status: 'blocked' }, { status: 'waiting', offlineSince: { not: null } }, { deliveryStatus: 'blocked' }],
      } },
    },
    {
      // A mention surfaces while its recipient can read the room (member, or open public non-DM channel).
      kind: 'mention',
      channel: { is: {
        organizationId: input.organizationId,
        ...(input.teamId ? channelInTeamWhere(input.teamId, scopeViewer) : {}),
        OR: [
          { members: { some: { userId: input.userId } } },
          { deletedAt: null, systemChannelType: null, type: { not: 'dm' }, visibility: 'public' },
        ],
      } },
    },
    {
      kind: 'task_due',
      OR: [
        {
          task: { is: { ...(input.teamId ? { AND: [taskInTeamWhere(input.teamId, scopeViewer)] } : {}),
            archivedAt: null, assigneeUserId: input.userId, organizationId: input.organizationId,
            status: { notIn: [...TERMINAL_TASK_STATUSES, 'failed'] }, remindAt: { lte: new Date() } } },
        },
        financeComplianceAlertWhere(input),
      ],
    },
    {
      kind: 'task_assigned',
      task: {
        is: {
          archivedAt: null,
          assigneeUserId: input.userId,
          organizationId: input.organizationId,
          status: { notIn: [...TERMINAL_TASK_STATUSES] },
          project: {
            is: {
              ...(input.teamId ? projectInTeamWhere(input.teamId, scopeViewer) : {}),
              members: { some: { userId: input.userId } },
            },
          },
        },
      },
    },
    {
      // A ticket on a board this person watches changed. The writer told only
      // watchers who may read the project (`resolveBoardWatchRecipients`); the
      // bell asks the live rows the same question, like every other arm: the
      // ticket is still there, and its project is still theirs to read — as a
      // member, or as an organisation owner or admin. This kind had no arm at
      // all, so every row the watch wrote was invisible to its recipient.
      kind: 'board_ticket_changed',
      AND: [
        { task: { is: {
          archivedAt: null,
          organizationId: input.organizationId,
          project: {
            is: {
              ...(input.teamId ? projectInTeamWhere(input.teamId, scopeViewer) : {}),
              deletedAt: null,
              organizationId: input.organizationId,
            },
          },
        } } },
        { OR: [
          alertAdministratorWhere(input),
          { task: { is: {
            organizationId: input.organizationId,
            project: { is: { members: { some: { userId: input.userId } } } },
          } } },
        ] },
      ],
    },
    {
      // A schedule that stopped; revalidated against live trigger health.
      kind: 'trigger_health',
      trigger: { is: {
        status: { in: ['error', 'needs_reauthorization'] },
        healthAlerts: readerAlertsWhere(input),
        AND: [visibleTriggerWhere(input.userId), { OR: [
          { agent: null }, { agent: { visibility: 'team' } }, { agent: { ownerUserId: input.userId } },
        ] }],
      } },
    },
    {
      // A ticket trigger waiting on machine access; org admin only, stops surfacing once standing policy exists.
      kind: 'trigger_machine_access',
      AND: [
        { trigger: { is: {
          agent: { is: { deletedAt: null } },
          standingPolicies: { none: { status: { in: ['preparing', 'live'] } } },
          type: 'ticket_changed',
          healthAlerts: readerAlertsWhere(input),
        } } },
        alertAdministratorWhere(input),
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
        { budgetAlert: { is: { organizationId: input.organizationId } } },
        alertAdministratorWhere(input),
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
            is: { enabled: true, organizationId: input.organizationId, productSlug: 'deep-crm',
              ...(input.teamId ? { teamId: input.teamId } : {}) },
          },
        },
        alertAdministratorWhere(input),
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
              ...(input.teamId ? { teamId: input.teamId } : {}),
              metadata: { path: ['sync', 'health'], equals: 'needs_reauthorization' },
            },
          },
        },
        alertAdministratorWhere(input),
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
            is: { healthState: 'needs_reauthorization', healthAlerts: readerAlertsWhere(input) },
          },
        },
        // Repair permission is live, not something the alert remembered when
        // it was created. A demoted administrator must not retain a durable
        // doorway into a rule they can no longer re-authorize.
        alertAdministratorWhere(input),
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
          organizationId: input.organizationId,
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
      // without anything having to remember to delete it. Owners and admins
      // are rung in every team, so the bell shows it only in the approval's
      // own team (`approvalInTeamWhere`), as the approvals list does.
      kind: 'approval_requested',
      approvalRequest: {
        is: { organizationId: input.organizationId, status: 'pending',
          ...(input.teamId ? { AND: [approvalInTeamWhere(input.teamId, scopeViewer)] } : {}) },
      },
    },
    {
      // Workflow failures remain visible while the run is failed and the recipient can still read its installation.
      kind: 'workflow_run_failed',
      AND: [
        { workflowRun: { is: { organizationId: input.organizationId, status: 'failed' } } },
        { OR: [
          alertAdministratorWhere(input),
          { workflowRun: { is: { organizationId: input.organizationId, installation: { is: {
            organizationId: input.organizationId,
            OR: [
              { channelId: null },
              { channel: { is: { organizationId: input.organizationId, OR: [
                { visibility: 'public' }, { members: { some: { userId: input.userId } } },
              ] } } },
            ],
          } } } } },
        ] },
      ],
    },
    {
      // Keep the invite history while checking current room participation for
      // every alert read and delivery.
      kind: 'call_missed',
      call: { is: {
        missedAlerts: readerAlertsWhere(input),
        channel: { is: {
          organizationId: input.organizationId,
          deletedAt: null,
          members: { some: { userId: input.userId } },
        } },
      } },
    },
    {
      // Invitations live in UOA, so there is no local relation to revalidate.
      // Every verified /org/me read at login and token rotation reconciles
      // these rows, and acceptance deletes one immediately. The outer user
      // membership clause still requires an active membership in whichever
      // organisation currently owns the recipient's bell.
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
            is: visibleKnowledgeSpaceWhere({ ...input, uoaMembershipVerified: Boolean(input.currentAuthority),
              teamId: input.teamId ?? NO_SELECTED_TEAM_ID }),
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
          space: { is: knowledgeSpaceInTeamWhere(input.teamId ?? NO_SELECTED_TEAM_ID, null) },
        },
      },
    },
    clientsAttentionAlertVisibility(input),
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
      // Folder sync on a private computer (docs/standards/folder-sync.md): its
      // pairing owner's alone, while they still own it and it still syncs.
      // A health row surfaces while the sync is still unhealthy and a conflict
      // row while the computer has an open conflict, so reauthorizing or
      // deciding stops it surfacing with nothing to delete. Removing the
      // computer cascades the row away; turning sync off hides it.
      kind: 'executor_folder_sync',
      executor: {
        is: {
          organizationId: input.organizationId,
          pairingOwnerUserId: input.userId,
          removedAt: null,
          scopeKind: 'private',
          folderSync: { is: { ownerUserId: input.userId, status: { not: 'disabled' } } },
        },
      },
      OR: [
        {
          metadata: { path: ['type'], equals: 'health' },
          executor: { is: { folderSync: { is: { healthReason: { not: null } } } } },
        },
        {
          metadata: { path: ['type'], equals: 'conflict' },
          executor: { is: { folderSyncConflicts: { some: { state: 'open' } } } },
        },
      ],
    },
    {
      // A coding session on a private computer (docs/executor-protocol/live-sessions.md):
      // its pairing owner's alone, while they still own the computer. A wait
      // surfaces only while the session still waits on something they can
      // answer, so answering it — anywhere — stops it surfacing with nothing
      // to delete; a finished turn, a failure or a close is history and stays.
      // Removing the computer, or the session row, cascades the row away.
      kind: 'executor_session',
      executor: {
        is: {
          organizationId: input.organizationId,
          pairingOwnerUserId: input.userId,
          removedAt: null,
          scopeKind: 'private',
          status: { not: 'revoked' },
        },
      },
      OR: [
        {
          metadata: { path: ['reason'], equals: 'waiting' },
          executorHostSession: { is: { pendingKind: { not: null }, pendingAnswerable: true } },
        },
        { metadata: { path: ['reason'], equals: 'turn_finished' } },
        { metadata: { path: ['reason'], equals: 'failed' } },
        { metadata: { path: ['reason'], equals: 'closed' } },
      ],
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
          // The submission is another organisation's listing; the review
          // queue is every super-admin's, so it is bounded by the reader.
          metadata: { path: ['reason'], equals: 'submitted' },
          user: { id: input.userId, superAdmin: true },
          agentListingVersion: { is: { status: 'in_review', alerts: readerAlertsWhere(input) } },
        },
        {
          NOT: { metadata: { path: ['reason'], equals: 'submitted' } },
          agentListingVersion: {
            is: {
              listing: {
                is: {
                  organizationId: input.organizationId,
                  ...(input.teamId ? { teamId: input.teamId } : {}),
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
        alertAdministratorWhere(input),
      ],
    },
    {
      // Tell a supervisor (docs/standards/safeguarding-review.md): an admin's
      // row while they are still an admin. It does not depend on the
      // conversation still being readable: a safeguarding case opened later
      // must change nothing an admin can see, the bell included, so the row
      // stays and what it opens answers as for any conversation they cannot read.
      kind: 'supervisor_concern',
      AND: [
        { supervisorConcern: { is: { organizationId: input.organizationId } } },
        alertAdministratorWhere(input),
      ],
    },
    {
      // A safeguarding case waiting, for a current safeguarding reviewer only,
      // while it is open and is not a case of the organisation being read.
      kind: 'safeguarding_case',
      user: { id: input.userId, superAdmin: true, safeguardingReviewer: true },
      safeguardingCase: { is: { decidedAt: null, NOT: { organizationId: input.organizationId },
        alerts: readerAlertsWhere(input) } },
    },
    ...connectionHealthAlertVisibility(input),
    agentModelHealthAlertVisibility(input),
    ...calendarShiftAlertVisibility(input),
    ...billingAlertVisibility(input),
  ], input.onlyKinds)
  const includeFinanceCompliance = input.onlyKinds === undefined || input.onlyKinds.includes('task_due')
  return {
    organizationId: input.organizationId,
    userId: input.userId,
    ...alertReaderWhere(input),
    ...alertTeamBoundaryWhere(
      input.teamId,
      input,
      includeFinanceCompliance ? { kind: 'task_due' as const, ...financeComplianceAlertWhere(input) } : null,
    ),
    ...kindArms,
  }
}
