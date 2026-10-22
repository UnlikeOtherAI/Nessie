import { ApiClientError } from '@nessie/client-core'
import type { DeepCrmApprovalContext, DeepCrmReadiness } from '@nessie/schemas'
import { deepCrmText } from './deep-crm-readiness-copy'

/**
 * Who may press a DeepCRM approval card, and what it says once it is decided
 * (docs/plans/2026-09-28-deepcrm-agent-tools/approvals.md → "The card").
 *
 * DeepCRM decides who may answer: its `confirm` is answered by the same person
 * the run acts for, its `approval` by a different team admin or owner. The
 * resolve route checks the same rules from the presser's live sign-in; the
 * card reads the viewer's standing from the products list's `crm.viewer` so it
 * never offers a press the route refuses, and says why in words. Pure, so
 * every viewer state is tested without a DOM.
 */

export type DeepCrmApprovalStanding =
  /** Enabled: this viewer is who DeepCRM needs. */
  | 'may_press'
  /** An approval: the viewer asked for it, and someone else must decide. */
  | 'requester'
  /** A confirmation: only the person the run acts for answers it. */
  | 'not_person'
  /** Not signed in with UnlikeOtherAI for the request's team (or acting in another team). */
  | 'not_signed_in'
  /** Signed in, but their team role does not satisfy the approval's. */
  | 'role'

export type DeepCrmApprovalViewer = {
  userId: string | null
  /** The team this session acts in — the team `crm.viewer` describes. */
  teamId: string | null
  /** `crm.viewer` for that team, or null when the products list sent none. */
  crm: Pick<DeepCrmReadiness['viewer'], 'role' | 'signedIn'> | null
}

const satisfies = (
  role: DeepCrmReadiness['viewer']['role'],
  required: DeepCrmApprovalContext['requiredRole'],
): boolean => (required === 'owner' ? role === 'owner' : role === 'owner' || role === 'admin')

export const deepCrmApprovalStanding = (
  context: DeepCrmApprovalContext,
  viewer: DeepCrmApprovalViewer,
): DeepCrmApprovalStanding => {
  const signedIn = viewer.crm?.signedIn === true && viewer.teamId === context.teamId
  if (context.kind === 'confirm') {
    if (viewer.userId !== context.requesterUserId) return 'not_person'
    return signedIn ? 'may_press' : 'not_signed_in'
  }
  if (viewer.userId === context.requesterUserId) return 'requester'
  if (!signedIn) return 'not_signed_in'
  return satisfies(viewer.crm?.role ?? null, context.requiredRole) ? 'may_press' : 'role'
}

/** Who may press, in words — also the reason a member's disabled buttons give. */
export const deepCrmWhoMayPress = (context: DeepCrmApprovalContext): string => {
  if (context.requesterName === null) {
    return deepCrmText(context.kind === 'confirm' ? 'approval.whoConfirmUnnamed'
      : context.requiredRole === 'owner' ? 'approval.whoOwnerUnnamed' : 'approval.whoAdminUnnamed')
  }
  const name = context.requesterName
  if (context.kind === 'confirm') return deepCrmText('approval.whoConfirm', { name })
  return context.requiredRole === 'owner'
    ? deepCrmText('approval.whoOwner', { name })
    : deepCrmText('approval.whoAdmin', { name })
}

/** Why the buttons are disabled for this viewer; null when they may press. */
export const deepCrmStandingReason = (
  standing: DeepCrmApprovalStanding,
  context: DeepCrmApprovalContext,
): string | null => {
  switch (standing) {
    case 'may_press':
      return null
    case 'requester':
      return deepCrmText('approval.youAsked')
    case 'not_signed_in':
      return deepCrmText('approval.signIn', { team: context.teamName ?? deepCrmText('team.thisTeam') })
    case 'not_person':
    case 'role':
      return deepCrmWhoMayPress(context)
  }
}

/**
 * The resolve route's own refusals, in the card's words. The card reads the
 * viewer's standing before offering a press, so one of these means that
 * standing moved (a sign-in lapsed, a role changed in UnlikeOtherAI) between
 * the read and the press. Null for any other failure, which the caller words.
 */
export const deepCrmResolveFailure = (
  error: unknown,
  context: DeepCrmApprovalContext,
): string | null => {
  if (!(error instanceof ApiClientError)) return null
  switch (error.code) {
    case 'DEEPCRM_SIGN_IN_REQUIRED':
      return deepCrmText('approval.signIn', { team: context.teamName ?? deepCrmText('team.thisTeam') })
    case 'DEEPCRM_APPROVER_MUST_DIFFER':
      return deepCrmText('approval.youAsked')
    case 'DEEPCRM_APPROVER_ROLE_REQUIRED':
    case 'APPROVER_REQUIRED':
      return deepCrmWhoMayPress(context)
    default:
      return null
  }
}

export type DeepCrmResolvedRecord = {
  createdAt: string
  expiresAt: string
  resolutionNote: string | null
  resolvedAt: string | null
  status: string
}

/** "23 hours", "14 minutes": how long the request waited before it expired. */
const waited = (record: DeepCrmResolvedRecord): string => {
  const minutes = Math.round((Date.parse(record.expiresAt) - Date.parse(record.createdAt)) / 60_000)
  if (!Number.isFinite(minutes) || minutes <= 0) return deepCrmText('approval.waitedUnknown')
  return minutes < 60
    ? deepCrmText('approval.minutes', { count: minutes })
    : deepCrmText('approval.hours', { count: Math.round(minutes / 60) })
}

/**
 * The line a decided card keeps: who decided and when, a rejection's note
 * beneath it, or why nobody could — DeepCRM changed the tool, or the team's
 * DeepCRM was turned off, before anyone decided.
 */
export const deepCrmResolvedCopy = (
  record: DeepCrmResolvedRecord,
  context: DeepCrmApprovalContext,
  resolverName: string | null,
  formatTime: (iso: string) => string,
): { line: string; note: string | null } => {
  const name = resolverName ?? deepCrmText('approval.someone')
  const when = record.resolvedAt ? formatTime(record.resolvedAt) : ''
  const confirm = context.kind === 'confirm'
  switch (record.status) {
    case 'approved':
      return {
        line: deepCrmText(confirm ? 'approval.confirmedBy' : 'approval.approvedBy', { name, when }),
        note: null,
      }
    case 'rejected':
      return {
        line: deepCrmText(confirm ? 'approval.declinedBy' : 'approval.rejectedBy', { name, when }),
        note: record.resolutionNote?.trim() ? record.resolutionNote.trim() : null,
      }
    case 'expired':
      if (record.resolutionNote === 'tool_changed') {
        return { line: deepCrmText('approval.toolChanged'), note: null }
      }
      if (record.resolutionNote === 'team_off') {
        return { line: deepCrmText('approval.teamOff', { team: context.teamName ?? deepCrmText('team.thisTeam') }), note: null }
      }
      return { line: deepCrmText('approval.expired', { duration: waited(record) }), note: null }
    default:
      return { line: deepCrmText('approval.closed'), note: null }
  }
}
