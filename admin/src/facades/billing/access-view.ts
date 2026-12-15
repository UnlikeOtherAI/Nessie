import type { BillingAccess, BillingAttentionKind, UserAlertRecord } from '@nessie/schemas'

/**
 * What one person needs to know about their organisation's access, as one
 * title, one sentence and at most one action. Keys are `billing:access.*`.
 */
export type BillingAccessView = {
  /** `paused` replaces the page; the rest are reminders in Alerts. */
  kind: 'trial' | 'deadline' | 'credits' | 'paused'
  title: string
  body: string
  /** A second sentence for a billing manager whose credits are also empty. */
  extra: string | null
  /** A billing manager's one action. Everyone else acts by asking an admin. */
  action: string | null
  dismissible: boolean
}

const view = (kind: BillingAccessView['kind'], title: string, body: string, action: string | null,
  extra: string | null = null): BillingAccessView => ({
  kind, title, body, action, extra,
  // A payment deadline stays visible to the person who can meet it.
  dismissible: kind === 'trial' || kind === 'credits' || (kind === 'deadline' && action === null),
})

/** Null when nobody has anything to do: a paid organisation, or a member during the free trial. */
export const billingAccessView = (state: BillingAccess): BillingAccessView | null => {
  const manager = state.can_manage_billing
  const reason = state.manager_reason ?? null
  const { allowed, status } = state.access
  if (!allowed) {
    if (!manager) return view('paused', 'pausedTitle', 'memberPausedBody', null)
    if (reason === 'transition_ended') return view('paused', 'trialEndedTitle', 'trialEndedBody', 'setUpBilling')
    if (reason === 'setup_required') return view('paused', 'setupTitle', 'setupBody', 'setUpBilling')
    if (reason === 'card_expired') return view('paused', 'cardExpiredTitle', 'cardExpiredPausedBody', 'updatePayment')
    if (reason === 'payment_action_required') return view('paused', 'confirmTitle', 'confirmPausedBody', 'approvePayment')
    return view('paused', 'pausedTitle', 'pausedBody', 'goToBilling')
  }
  const creditsAlso = state.consumables.available ? null : 'creditsAlso'
  if (status === 'renewal_grace') {
    if (!manager) return view('deadline', 'memberDeadlineTitle', 'memberDeadlineBody', null)
    if (reason === 'card_expired') return view('deadline', 'cardExpiredTitle', 'cardExpiredBody', 'updatePayment', creditsAlso)
    if (reason === 'payment_action_required') return view('deadline', 'confirmTitle', 'confirmBody', 'approvePayment', creditsAlso)
    return view('deadline', 'renewalTitle', 'renewalBody', 'goToBilling', creditsAlso)
  }
  if (status === 'transition' && manager) return view('trial', 'trialTitle', 'trialBody', 'setUpBilling', creditsAlso)
  if (state.consumables.available) return null
  return manager ? view('credits', 'creditsTitle', 'creditsBody', 'addCredits')
    : view('credits', 'creditsTitle', 'memberCreditsBody', null)
}

/**
 * A dismissed reminder returns when its news changes: the trial and a member's
 * deadline once a day, empty credits the next time they run out.
 */
export const billingAccessDismissalKey = (state: BillingAccess, kind: BillingAccessView['kind'], now: Date): string =>
  [state.subject.organisation_id, state.subject.user_id, kind,
    kind === 'credits' ? '' : `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`].join(':')

export type BillingAccessReminder = {
  view: BillingAccessView
  deadline: string | null
  coveredAttention: readonly BillingAttentionKind[]
  dismiss: () => void
}

export const billingReminderCovers = (reminder: BillingAccessReminder | undefined, alert: UserAlertRecord): boolean =>
  alert.kind === 'billing_attention' && alert.billingAttention != null
    && (reminder?.coveredAttention.includes(alert.billingAttention) ?? false)

/** Keep an active billing action discoverable even when the durable inbox is read. */
export const alertsBadgeCount = (unread: number, reminder: BillingAccessReminder | undefined): number =>
  Math.max(unread, Number(Boolean(reminder)))

/** Durable notifications that repeat information in the active reminder. */
export const billingAttentionCoveredBy = (state: BillingAccess, view: BillingAccessView): BillingAttentionKind[] => {
  const kinds: BillingAttentionKind[] = []
  if (view.kind === 'credits' || view.extra === 'creditsAlso') kinds.push('credits_exhausted')
  if (view.kind === 'deadline' && view.action) {
    const reason = state.manager_reason
    if (reason === 'card_expired' || reason === 'payment_action_required') kinds.push(reason)
  }
  return kinds
}
