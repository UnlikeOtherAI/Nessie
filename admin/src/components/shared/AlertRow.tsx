import type { UserAlertRecord } from '../../facades/alerts/hooks'
import { teamInvitationLabel } from '../../lib/team-invitation-label'

const formatRelativeTime = (value: string): string => {
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) {
    return ''
  }

  const deltaMs = Date.now() - timestamp
  const minutes = Math.floor(deltaMs / 60_000)
  if (minutes < 1) {
    return 'just now'
  }
  if (minutes < 60) {
    return `${minutes}m ago`
  }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    return `${hours}h ago`
  }
  const days = Math.floor(hours / 24)
  if (days < 7) {
    return `${days}d ago`
  }
  return new Date(timestamp).toLocaleDateString()
}

// Shared inner content of one alert row (unread dot, mention text, relative
// timestamp). The wrapping container differs per surface: the top-bar bell
// uses .admin-topbar-menu-item, the /alerts page an admin-card row.
type AlertRowProps = {
  acceptError?: string | null
  accepting?: boolean
  alert: UserAlertRecord
  className?: string
  onAcceptInvitation?: () => void
  onOpen?: () => void
}

const BUDGET_PERIOD_PHRASE = { monthly: 'this month', weekly: 'this week', yearly: 'this year' } as const

// A team or project reads with its kind ("The Design team") unless its name
// already ends in it: a team called "Default Team" is not "the Default Team
// team".
const namedScope = (name: string, kind: 'project' | 'team'): string =>
  new RegExp(`\\b${kind}$`, 'i').test(name.trim()) ? name : `The ${name} ${kind}`

// Which budget, what happened, and when. The scope is named by its current
// name; a budget whose scope is gone still reads as a budget of its kind.
const describeBudgetAlert = (budget: NonNullable<UserAlertRecord['budgetAlert']>): string => {
  const scope = budget.scopeType === 'organization'
    ? budget.scopeName ?? 'The organisation'
    : budget.scopeName
      ? namedScope(budget.scopeName, budget.scopeType)
      : `A ${budget.scopeType}`
  const period = BUDGET_PERIOD_PHRASE[budget.period]
  if (budget.kind === 'blocked') {
    return `${scope} is over its budget ${period}, so its automations have stopped`
  }
  return budget.percentUsed === null
    ? `${scope} reached its budget’s warning level ${period}`
    : `${scope} has used ${budget.percentUsed}% of its budget ${period}`
}

const describeAlert = (alert: UserAlertRecord): string => {
  const actor = alert.actorDisplayName ?? 'Someone'
  if (alert.kind === 'budget_alert') {
    // No actor: a budget crossing its warning level or stopping work is the
    // platform reporting, not anyone doing something.
    return alert.budgetAlert ? describeBudgetAlert(alert.budgetAlert) : 'A budget needs your attention'
  }
  if (alert.kind === 'team_invitation') {
    if (!alert.metadata) return 'You’ve been invited to a team'
    // The organisation is part of the name, not decoration: this row is often
    // the only place a cross-organisation invitation is offered, and "General"
    // on its own does not say which organisation invited you.
    const target = teamInvitationLabel(alert.metadata)
    return alert.metadata.invitedBy
      ? `${alert.metadata.invitedBy} invited you to ${target}`
      : `You’re invited to ${target}`
  }
  if (alert.kind === 'trigger_health') {
    // No actor: nobody did this, a schedule stopped being able to run.
    return 'A scheduled task stopped running'
  }
  if (alert.kind === 'trigger_machine_access') {
    // An agent set this trigger up for the reader, who is its author; its
    // machines are the one thing no agent may set up. The link opens the
    // trigger's Machine access section, where they do.
    const trigger = alert.triggerName ?? 'A ticket trigger'
    return `${trigger} needs machine access: set it up from its Machine access section, `
      + 'or with the Agent Designer'
  }
  if (alert.kind === 'automatic_membership_health') {
    const team = alert.automaticMembershipRuleTeamName
    return team
      ? `Automatic access to ${team} needs reauthorization`
      : 'Automatic access needs reauthorization'
  }
  if (alert.kind === 'board_source_health') {
    // Also no actor, and deliberately without the provider's name: what is
    // wrong belongs on the source's own page, where the remedy is a button.
    return 'A board source stopped syncing'
  }
  if (alert.kind === 'local_inference_health') {
    // No host label, model name or failure detail travels through the bell:
    // that data names a private computer and belongs only on its owner-only
    // recovery surface.
    return 'Your local Ollama connection needs attention'
  }
  if (alert.kind === 'board_ticket_changed') {
    // Deliberately without the ticket's title: this reaches a lock screen, and
    // the title is exactly what must not travel there. The row opens the card.
    return 'A ticket you watch changed'
  }
  if (alert.kind === 'workflow_run_failed') {
    return 'A workflow run failed'
  }
  if (alert.kind === 'task_set_health') {
    return 'A task set needs attention'
  }
  if (alert.kind === 'approval_requested') {
    // Deliberately generic: the alert body reaches a lock screen, and what is
    // waiting for approval is exactly the thing that must not travel there.
    //
    // A request from a paired agent has no actor to name — the credential acts
    // as the reader themselves, so "Someone needs your approval" would be both
    // vague and, read literally, wrong.
    return alert.actorDisplayName
      ? `${alert.actorDisplayName} needs your approval`
      : 'An agent needs your approval'
  }
  if (alert.kind === 'task_assigned') return `${actor} assigned work to you`
  if (alert.kind === 'knowledge_published') return `${actor} published knowledge for you`
  // Deliberately without the document's title: this row reaches a bell a
  // colleague may be looking over, and the title of somebody's private
  // document is exactly what a one-line summary must not carry. The row opens
  // it, and Shared with me lists it.
  if (alert.kind === 'knowledge_shared') return `${actor} shared a document with you`
  if (alert.kind === 'call_missed') {
    return `Missed call from ${actor}${alert.channelLabel ? ` in ${alert.channelLabel}` : ''}`
  }
  if (alert.isAnnouncement) {
    return `${actor} posted an announcement${alert.channelLabel ? ` in ${alert.channelLabel}` : ''}`
  }
  return `${actor} mentioned you${alert.channelLabel ? ` in ${alert.channelLabel}` : ''}`
}

export const AlertRow = ({
  acceptError,
  accepting = false,
  alert,
  className,
  onAcceptInvitation,
  onOpen,
}: AlertRowProps) => {
  const unread = alert.readAt === null
  const invite = alert.kind === 'team_invitation' ? alert.metadata : null
  const description = describeAlert(alert)

  return (
    <div className={['flex w-full flex-wrap items-center gap-2', className ?? ''].join(' ')}>
      <button
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
        onClick={onOpen}
        type="button"
      >
        <span
          aria-hidden="true"
          className={[
            'mt-1.5 h-2 w-2 shrink-0 rounded-full',
            unread ? 'bg-[color:var(--accent)]' : '',
          ].join(' ')}
        />
        <span
          className={[
            'min-w-0 flex-1',
            unread ? 'font-semibold text-[color:var(--tx)]' : 'text-[color:var(--tx2)]',
          ].join(' ')}
        >
          {description}
        </span>
        <span className="shrink-0 text-xs font-normal text-[color:var(--tx3)]">
          {formatRelativeTime(alert.createdAt)}
        </span>
      </button>
      {invite && onAcceptInvitation ? (
        <button
          className="rounded-md bg-[color:var(--accent)] px-2 py-1 text-xs font-semibold text-[color:var(--on-accent)] disabled:opacity-60"
          disabled={accepting}
          onClick={onAcceptInvitation}
          type="button"
        >
          {accepting ? 'Accepting…' : 'Accept'}
        </button>
      ) : null}
      {acceptError ? (
        <span className="w-full text-xs text-[color:var(--danger-text)]" role="alert">
          {acceptError}
        </span>
      ) : null}
    </div>
  )
}
