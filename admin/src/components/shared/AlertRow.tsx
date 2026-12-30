import i18n from '../../i18n/i18n'
import type { UserAlertRecord } from '../../facades/alerts/hooks'
import { ownDays } from '../../lib/local-datetime'
import { teamInvitationLabel } from '../../lib/team-invitation-label'
import { useTranslation } from 'react-i18next'
import { formatDateTime, formatDay, formatRelativeTime } from '../../i18n/formatters'
import { smsCountryName } from '../../facades/sms/display'
import { AlertMessage } from './AlertMessage'

// Shared inner content of one alert row (unread dot, mention text, relative
// timestamp). The wrapping container differs per surface: the top-bar bell
// uses .admin-topbar-menu-item, the /alerts page an admin-card row.
type AlertRowProps = {
  acceptError?: string | null
  accepting?: boolean
  alert: UserAlertRecord
  className?: string
  /** A surface's own words for an alert; null keeps the row's. */
  describe?: (alert: UserAlertRecord) => string | null
  onAcceptInvitation?: () => void
  onOpen?: () => void
}

const describeAlert = (
  alert: UserAlertRecord,
  translate: (key: string, options?: Record<string, string>) => string,
  locale?: string,
): string => {
  const actor = alert.actorDisplayName ?? translate('alertRow.someone')
  if (alert.kind === 'supervisor_concern') {
    // The member's name and the judgement's own line, written for the supervisor.
    const concern = alert.supervisorConcern
    return concern
      ? translate('alertRow.supervisorConcern', { name: actor, reason: concern.reason })
      : translate('alertRow.supervisorConcernUnknown', { name: actor })
  }
  if (alert.kind === 'safeguarding_case') {
    // Names nothing: the case page is where a reviewer reads it.
    return translate('alertRow.safeguardingCase')
  }
  if (alert.kind === 'sms_application_decision') {
    const decision = alert.smsApplicationDecision
    return decision
      ? translate(`alertRow.smsApplicationDecision.${decision.status}`, {
        country: smsCountryName(decision.country, locale) })
      : translate('alertRow.smsApplicationDecision.unknown')
  }
  if (alert.kind === 'billing_attention') {
    return translate(`alertRow.billingAttention.${alert.billingAttention ?? 'unknown'}`)
  }
  if (alert.kind === 'billing_funding_request') {
    return translate('alertRow.billingFundingRequest')
  }
  if (alert.kind === 'budget_alert') {
    const budget = alert.budgetAlert
    if (!budget) return translate('alertRow.budgetNeedsAttention')
    const scopeKind = budget.scopeType === 'organization'
      ? translate('alertRow.budgetOrganization')
      : translate(`alertRow.budgetScope.${budget.scopeType}`)
    const scope = budget.scopeType === 'organization'
      ? budget.scopeName ?? scopeKind
      : budget.scopeName
        ? translate('alertRow.budgetNamedScope', { name: budget.scopeName, kind: scopeKind })
        : translate('alertRow.budgetUnknownScope', { kind: scopeKind })
    const period = translate(`alertRow.budgetPeriod.${budget.period}`)
    if (budget.kind === 'blocked') {
      return translate('alertRow.budgetBlocked', { scope, period })
    }
    return budget.percentUsed === null
      ? translate('alertRow.budgetThreshold', { scope, period })
      : translate('alertRow.budgetPercent', { scope, percent: String(budget.percentUsed), period })
  }
  if (alert.kind === 'team_invitation') {
    if (!alert.metadata) return translate('alertRow.teamInvitation')
    if (alert.metadata.teamName === null && !alert.metadata.orgName) return translate('alertRow.teamInvitation')
    // The organisation is part of the name, not decoration: this row is often
    // the only place a cross-organisation invitation is offered, and "General"
    // on its own does not say which organisation invited you.
    const target = teamInvitationLabel(alert.metadata)
    return alert.metadata.invitedBy
      ? translate('alertRow.invitedBy', { name: alert.metadata.invitedBy, target })
      : translate('alertRow.invitedTo', { target })
  }
  if (alert.kind === 'trigger_health') {
    // No actor: nobody did this, a schedule stopped being able to run.
    if (alert.scheduledTriggerFailure) {
      const options = { ns: 'triggers' }
      return [i18n.t(`circuit.errors.${alert.scheduledTriggerFailure}`, options),
        i18n.t('circuit.resumeHelp', options)].join(' ')
    }
    return translate('alertRow.triggerStopped')
  }
  if (alert.kind === 'automatic_membership_health') {
    const team = alert.automaticMembershipRuleTeamName
    return team
      ? translate('alertRow.automaticAccessTeam', { team })
      : translate('alertRow.automaticAccess')
  }
  if (alert.kind === 'deep_crm_tools_changed') {
    // No tool names: which tools wait for a grant is on the app page's Agents
    // tab, where an owner grants them, and the line can reach a lock screen.
    return alert.deepCrmTeamName
      ? translate('alertRow.deepCrmToolsChangedTeam', { team: alert.deepCrmTeamName })
      : translate('alertRow.deepCrmToolsChanged')
  }
  if (alert.kind === 'deep_crm_sync_health') {
    // The remedy is Sync as me on the app page; nothing about why travels here.
    return alert.deepCrmTeamName
      ? translate('alertRow.deepCrmSyncTeam', { team: alert.deepCrmTeamName })
      : translate('alertRow.deepCrmSync')
  }
  if (alert.kind === 'board_source_health') {
    // Also no actor, and deliberately without the provider's name: what is
    // wrong belongs on the source's own page, where the remedy is a button.
    return translate('alertRow.boardSourceStopped')
  }
  if (alert.kind === 'clients_attention') {
    // No actor either: a channel stopped working, or an agent needs a person.
    // The names are read when the bell is, so a renamed channel reads by its
    // current name; the agent's own words stay in the conversation.
    const summary = alert.clientsAttention
    if (!summary) return translate('alertRow.clientsAttention')
    if (summary.reason === 'channel_needs_reconnecting') {
      return translate('alertRow.clientsReconnect', {
        channel: summary.channelLabel,
        provider: translate(`alertRow.clientsProvider.${summary.provider}`),
      })
    }
    if (summary.reason === 'service_paused') {
      // The remedy is a manager saving the service again on the channel's page.
      return translate('alertRow.clientsServicePaused', { channel: summary.channelLabel })
    }
    if (summary.reason === 'website_chat_busy') {
      return translate('alertRow.clientsWebsiteChatBusy', { channel: summary.channelLabel })
    }
    if (summary.reason === 'agent_needs_help') {
      const agent = summary.agentName ?? translate('alertRow.clientsAnAgent')
      return summary.customerLabel
        ? translate('alertRow.clientsAgentHelp', { agent, customer: summary.customerLabel })
        : translate('alertRow.clientsAgentHelpUnnamed', { agent })
    }
    // A customer run's alert or a flagged message: replies go on, and the cause is read in the conversation.
    const named = {
      agent: summary.agentName ?? translate('alertRow.clientsAnAgent'),
      customer: summary.customerLabel ?? translate('alertRow.clientsACustomer'),
    }
    if (summary.reason === 'customer_hot_lead') return translate('alertRow.clientsHotLead', named)
    if (summary.reason === 'customer_complaint') return translate('alertRow.clientsComplaint', named)
    if (summary.reason === 'customer_needs_review') return translate('alertRow.clientsNeedsReview', named)
    if (summary.reason === 'customer_message_flagged') return translate('alertRow.clientsMessageFlagged', named)
    if (summary.reason === 'customer_screening_limit') return translate('alertRow.clientsScreeningLimit', named)
    if (summary.reason === 'nessie_support_report') return translate('alertRow.clientsNessieSupportReport', named)
    return summary.customerLabel
      ? translate('alertRow.clientsRepliesPaused', { customer: summary.customerLabel })
      : translate('alertRow.clientsRepliesPausedUnnamed')
  }
  if (alert.kind === 'executor_folder_sync') {
    // Neither the computer nor a file is named: both are the owner's alone and
    // the line can reach a lock screen. The row opens the computer's Sync tab.
    const summary = alert.executorFolderSync
    if (summary?.type === 'conflict') return translate('alertRow.folderSyncConflict')
    return summary?.type === 'health'
      ? translate(`alertRow.folderSyncHealth.${summary.reason}`)
      : translate('alertRow.folderSyncAttention')
  }
  if (alert.kind === 'connection_health') {
    // The person's own account, so the bell names it and says the remedy:
    // sign in again, or allow the calendar. It is never a teammate's row.
    const health = alert.connectionHealth
    if (!health) return translate('alertRow.connectionHealth.unknown')
    if (health.provider === 'mailbox') return translate('alertRow.connectionHealth.mailbox', { account: health.account })
    const provider = health.provider === 'google'
      ? translate('alertRow.connectionHealth.provider.google') : translate('alertRow.connectionHealth.provider.microsoft')
    return health.reason === 'calendar_not_allowed'
      ? translate('alertRow.connectionHealth.calendar_not_allowed', { account: health.account, provider })
      : translate('alertRow.connectionHealth.sign_in_again', { account: health.account, provider })
  }
  if (alert.kind === 'mail_delivery') {
    // The sender's own bell, so it names the address that failed and says why.
    const mail = alert.mailDelivery
    if (!mail) return translate('alertRow.mailDelivery.unreadable')
    const { account, recipient } = mail
    if (mail.outcome === 'unknown') {
      return recipient ? translate('alertRow.mailDelivery.unknownTo', { account, recipient })
        : translate('alertRow.mailDelivery.unknown', { account })
    }
    const reason = translate(`alertRow.mailDelivery.reason.${mail.reason ?? 'refused'}`)
    if (mail.outcome === 'not_sent') {
      return recipient ? translate('alertRow.mailDelivery.notSentTo', { account, reason, recipient })
        : translate('alertRow.mailDelivery.notSent', { account, reason })
    }
    return recipient ? translate('alertRow.mailDelivery.bounced', { account, reason, recipient })
      : translate('alertRow.mailDelivery.bouncedUnnamed', { account, reason })
  }
  if (alert.kind === 'agent_model_health') {
    return alert.actorDisplayName
      ? translate('alertRow.agentModel.named', { agent: alert.actorDisplayName })
      : translate('alertRow.agentModel.unnamed')
  }
  if (alert.kind === 'executor_session') {
    // The bell is the owner's alone, so it names the session and its
    // computer, by the names they have now; a push says none of this.
    const summary = alert.executorSession
    if (!summary) return translate('alertRow.codingSession.unknown')
    const reason = translate(`alertRow.codingSession.reason.${
      summary.reason === 'waiting' ? summary.pendingKind ?? 'waiting' : summary.reason}`)
    const title = summary.title ?? ''
    const computer = summary.executorLabel ?? ''
    const shape = title ? computer ? 'named' : 'titleOnly' : computer ? 'computerOnly' : 'unnamed'
    return translate(`alertRow.codingSession.${shape}`, { computer, reason, title })
  }
  if (alert.kind === 'local_inference_health') {
    // No host label, model name or failure detail travels through the bell:
    // that data names a private computer and belongs only on its owner-only
    // recovery surface.
    return translate('alertRow.ollamaAttention')
  }
  if (alert.kind === 'board_ticket_changed') {
    // Deliberately without the ticket's title: this reaches a lock screen, and
    // the title is exactly what must not travel there. The row opens the card.
    return translate('alertRow.watchedTicketChanged')
  }
  if (alert.kind === 'workflow_run_failed') {
    return translate('alertRow.workflowFailed')
  }
  if (alert.kind === 'task_set_health') {
    return translate('alertRow.taskSetAttention')
  }
  if (alert.kind === 'approval_requested') {
    // Deliberately generic: the alert body reaches a lock screen, and what is
    // waiting for approval is exactly the thing that must not travel there.
    //
    // A request from a paired agent has no actor to name — the credential acts
    // as the reader themselves, so "Someone needs your approval" would be both
    // vague and, read literally, wrong.
    return alert.actorDisplayName
      ? translate('alertRow.approvalBy', { actor: alert.actorDisplayName })
      : translate('alertRow.agentApproval')
  }
  if (alert.kind === 'task_due') {
    if (!alert.taskId && alert.financeCompliance) {
      return `${alert.financeCompliance.title} (${alert.financeCompliance.dueDate})`
    }
    return translate('alertRow.taskDue')
  }
  if (alert.kind === 'calendar_shift') {
    // The title and time are what they were when it happened: a removed shift has nothing left to read.
    const shift = alert.calendarShift
    if (!shift) return translate('alertRow.calendarShift.unknown')
    const language = locale ?? 'en-GB'
    const when = shift.allDay ? formatDay(ownDays(shift).start, language) : formatDateTime(shift.start, language)
    const what = [shift.title, when, shift.where].filter(Boolean).join(' · ')
    const said = shift.count > 1
      ? translate('alertRow.calendarShift.andMore', { more: String(shift.count - 1), what }) : what
    return translate(`alertRow.calendarShift.${shift.reason}`, { actor, what: shift.note ? `${said} (${shift.note})` : said })
  }
  if (alert.kind === 'task_assigned') return translate('alertRow.taskAssigned', { actor })
  if (alert.kind === 'knowledge_published') return translate('alertRow.knowledgePublished', { actor })
  // Deliberately without the document's title: this row reaches a bell a
  // colleague may be looking over, and the title of somebody's private
  // document is exactly what a one-line summary must not carry. The row opens
  // it, and Shared with me lists it.
  if (alert.kind === 'knowledge_shared') return translate('alertRow.documentShared', { actor })
  if (alert.kind === 'call_missed') {
    return alert.channelLabel
      ? translate('alertRow.missedCallIn', { actor, channel: alert.channelLabel })
      : translate('alertRow.missedCall', { actor })
  }
  if (alert.isAnnouncement) {
    return alert.channelLabel
      ? translate('alertRow.announcedIn', { actor, channel: alert.channelLabel })
      : translate('alertRow.announced')
  }
  return alert.channelLabel
    ? translate('alertRow.mentionedIn', { actor, channel: alert.channelLabel })
    : translate('alertRow.mentioned', { actor })
}

export const AlertRow = ({
  acceptError,
  accepting = false,
  alert,
  className,
  describe,
  onAcceptInvitation,
  onOpen,
}: AlertRowProps) => {
  const { t, i18n } = useTranslation('inbox')
  const unread = alert.readAt === null
  const invite = alert.kind === 'team_invitation' ? alert.metadata : null
  const description = describe?.(alert) ?? describeAlert(alert, t, i18n.resolvedLanguage ?? i18n.language)

  return (
    <AlertMessage title={description} unread={unread} className={className} onOpen={onOpen}
      timestamp={formatRelativeTime(alert.createdAt, i18n.resolvedLanguage ?? i18n.language)}
      actions={invite && onAcceptInvitation ? (
        <button
          className="rounded-md bg-[color:var(--accent)] px-2 py-1 text-xs font-semibold text-[color:var(--on-accent)] disabled:opacity-60"
          disabled={accepting}
          onClick={onAcceptInvitation}
          type="button"
        >
          {accepting ? t('alertRow.accepting') : t('alertRow.accept')}
        </button>
      ) : null}>
      {acceptError ? (
        <span className="w-full text-xs text-[color:var(--danger-text)]" role="alert">
          {acceptError}
        </span>
      ) : null}
    </AlertMessage>
  )
}
