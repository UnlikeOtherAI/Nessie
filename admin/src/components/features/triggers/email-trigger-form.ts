import { EmailTriggerReplyBehaviorSchema, EmailTriggerSourceSchema, type EmailTriggerAccountRef,
  type EmailTriggerSetupOptions } from '@nessie/schemas'
import type { AgentTriggerRecord } from '../../../lib/api-client'
import type { EmailReplyDuration } from '../../../facades/triggers/email-reply-consent'

export type EmailTriggerFormState = {
  account?: EmailTriggerAccountRef
  /** A legacy filter can name only an id; resolve its kind from actual registered choices. */
  legacyAccountId?: string
  senderAccount?: EmailTriggerAccountRef
  replyBehavior: 'review' | 'draft' | 'automatic'
  /** How long the owner's Save allows automatic replies; Save is that approval. */
  replyDuration?: EmailReplyDuration
  legacy?: boolean
}
export const getDefaultEmailTriggerState = (): EmailTriggerFormState => ({ replyBehavior: 'review' })

export const isEmailReceivedTrigger = (
  trigger: Pick<AgentTriggerRecord, 'type'> & { config?: AgentTriggerRecord['config'] },
): boolean =>
  trigger.type === 'event' && Array.isArray(trigger.config?.events)
    && trigger.config.events.length === 1 && trigger.config.events[0] === 'comms.email.received'

/** Presentation only: interpreting an existing legacy scope never stamps sending authority. */
export const emailStateFromTrigger = (trigger: Pick<AgentTriggerRecord, 'type' | 'config'>): EmailTriggerFormState | null => {
  // An arrival watch is its own presentation (`ArrivalWatchPresentation.tsx`), never a legacy email trigger.
  if (!isEmailReceivedTrigger(trigger) || trigger.config?.watch !== undefined) return null
  const config = trigger.config ?? {}
  const source = EmailTriggerSourceSchema.safeParse(config.emailSource)
  if (source.success) {
    const behavior = EmailTriggerReplyBehaviorSchema.safeParse(config.emailReplyBehavior)
    return { account: source.data.account, senderAccount: source.data.senderAccount,
      replyBehavior: behavior.success ? behavior.data : 'review' }
  }
  const routing = config.mailboxRouting as { accountId?: unknown; source?: unknown } | undefined
  const filter = config.filter as { connectionId?: unknown; source?: unknown; provider?: unknown } | undefined
  const id = typeof routing?.accountId === 'string' ? routing.accountId
    : typeof filter?.connectionId === 'string' ? filter.connectionId : undefined
  const kind = routing?.source === 'mailbox' || filter?.source === 'mailbox' ? 'mailbox'
    : routing?.source === 'provider' || filter?.provider === 'google' || filter?.provider === 'microsoft' ? 'provider' : null
  return { replyBehavior: 'review', legacy: true, ...(id ? { legacyAccountId: id } : {}),
    ...(id && kind ? { account: { id, kind } } : {}) }
}

export const emailAccountChoice = (state: EmailTriggerFormState, options?: EmailTriggerSetupOptions) =>
  options?.accounts.find(row => state.account ? row.account.id === state.account.id
    && row.account.kind === state.account.kind
    : row.account.id === state.legacyAccountId)

/** The id the account routes take: `mailbox:<id>` or `comms:<id>`. */
export const emailAccountRouteId = (choice: NonNullable<ReturnType<typeof emailAccountChoice>>): string =>
  `${choice.account.kind === 'provider' ? 'comms' : 'mailbox'}:${choice.account.id}`

export const emailAccountSettingsUrl = (choice: NonNullable<ReturnType<typeof emailAccountChoice>>): string =>
  `${choice.personal ? '/settings/accounts' : '/admin/email-addresses'}/${emailAccountRouteId(choice)}`

/** The server writes a registered account's label as `<label> · <address>`, or the bare address. */
export const emailLabelAddress = (label: string): string => {
  const separator = label.lastIndexOf(' · ')
  return separator < 0 ? label : label.slice(separator + 3)
}

/**
 * An agent's email watch that replies by itself or drafts is a Clients role:
 * Clients owns it and it posts nowhere. The Personal Assistant's watch, and an
 * agent's in review mode, post into a conversation.
 */
export const isClientsEmailRole = (personalAssistant: boolean, replyBehavior: EmailTriggerFormState['replyBehavior']) =>
  !personalAssistant && replyBehavior !== 'review'

/**
 * Where a new email watch's save names as its destination: the Personal
 * Assistant's posts in the conversation it was set up from, an agent's in the
 * room the form names, else that one. The room is resolved first, and the
 * thread it was set up from goes with it exactly when the room is that
 * thread's: "Post in this conversation instead" then names its conversation.
 */
export const emailTriggerDestination = (input: {
  formChannelId: string | undefined
  personalAssistant: boolean
  pinnedChannelId: string | undefined
  pinnedThreadId: string | undefined
}): { targetChannelId: string | undefined; targetThreadId: string | undefined } => {
  const targetChannelId = (input.personalAssistant
    ? input.pinnedChannelId || input.formChannelId : input.formChannelId || input.pinnedChannelId) || undefined
  return {
    targetChannelId,
    targetThreadId: input.pinnedThreadId && targetChannelId !== undefined && targetChannelId === input.pinnedChannelId
      ? input.pinnedThreadId : undefined,
  }
}
