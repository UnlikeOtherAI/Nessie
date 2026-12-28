import type { resolveApprovalRequest } from './approvals.js'

/**
 * Keyed by the service's own error union (`Extract<...>['error']`) rather
 * than a hand-copied list of strings: a new refusal `resolveApprovalRequest`
 * returns and this map does not cover is a compile error, not a silent
 * "Unknown error" 400 at runtime (see FO1-11).
 */
type ApprovalResolveErrorCode = Extract<
  Awaited<ReturnType<typeof resolveApprovalRequest>>,
  { error: string }
>['error']

export const APPROVAL_RESOLVE_ERROR_MAP: Record<ApprovalResolveErrorCode, { code: number; message: string }> = {
  APPROVAL_AUTHORITY_DENIED: { code: 403, message: 'This connection can no longer decide this approval.' },
  APPROVAL_VERSION_CONFLICT: { code: 409, message: 'Review the current version before deciding.' },
  FINANCE_REVIEW_REQUIRED: { code: 409, message: 'Review this proposal in Finance.' },
  OUTREACH_NOT_AUTHORIZED: { code: 403, message: 'A current channel manager must approve this batch.' },
  OUTREACH_RENDERING_STALE: { code: 409, message: 'Review the batch before sending it.' },
  OUTREACH_REVISION_CONFLICT: { code: 409, message: 'The batch changed; review it again.' },
  DOCUMENT_REVIEW_REQUIRED: { code: 409, message: 'Request publication again to review the current draft.' },
  PLATFORM_SKILL_CHANGED: { code: 409, message: 'This skill changed. Check the current version and request publication again.' },
  PUBLICATION_CHANGED: { code: 409, message: 'This ticket draft changed or its work access ended. Prepare a new draft.' },
  ALREADY_RESOLVED: { code: 409, message: 'Approval already resolved' },
  SELF_APPROVAL: { code: 403, message: 'Cannot approve your own request' },
  SUPERVISED_MEMBER: { code: 403, message: "This is for the team's admins. Ask one of them to do it." },
  // The strongest refusal on this surface: an approval pinned to a specific
  // person cannot be resolved by anyone else, even another owner — a 403,
  // not the generic 400 it used to fall through to.
  APPROVER_REQUIRED: { code: 403, message: 'Only the named approver may resolve this request' },
  EXPIRED: { code: 410, message: 'Approval request has expired' },
  ROLE_REQUIRED: { code: 403, message: 'You do not have the required approver role' },
  RUN_NOT_WAITING: { code: 409, message: 'Approval is not ready to resolve' },
  // A DeepCRM card's continuation is signed as whoever presses, so DeepCRM's
  // own rules decide who may: approvals.md → "Who may press". A 403, not a
  // 401: the admin's client reads any 401 as its own session expiring.
  DEEPCRM_SIGN_IN_REQUIRED: {
    code: 403,
    message: 'Sign in with UnlikeOtherAI in this team to answer this.',
  },
  DEEPCRM_APPROVER_MUST_DIFFER: {
    code: 403,
    message: 'You asked for this change; a different team admin or owner must approve it.',
  },
  DEEPCRM_APPROVER_ROLE_REQUIRED: {
    code: 403,
    message: 'A team admin or owner approves this, and only a team owner approves an owner-only change.',
  },
}
