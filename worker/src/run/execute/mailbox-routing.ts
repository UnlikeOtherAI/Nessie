// Mailbox routing.
//
// Decided from STRUCTURAL facts only — which tools the toolset actually
// assembled — in the same shape as `research-routing.ts`. Nothing here reads
// message content: whether the person wants their inbox triaged, and how
// broadly, is the model's judgement from the conversation it can see.

export type MailboxRoutingFacts = {
  /** The requesting person's own Google mailbox, through Gmail's API. */
  hasGoogleMailTools: boolean
  /** A mailbox somebody connected over SMTP/IMAP. */
  hasConnectedMailboxTools: boolean
  /** A Microsoft 365 mailbox, through Microsoft Graph Mail. */
  hasMicrosoftMailTools?: boolean
  hasComposeTool?: boolean
  hasM365ComposeTool?: boolean
  hasMailBridgeTools?: boolean
  hasChannelsInboxTools?: boolean
  hasCalendarTools: boolean
  hasDelegate: boolean
}

/** The mailbox routing facts of a run's resolved toolset. */
export const mailboxRoutingFactsOf = (toolIds: ReadonlySet<string>): MailboxRoutingFacts => ({
  hasComposeTool: toolIds.has('mailbox_compose'),
  hasM365ComposeTool: toolIds.has('m365_compose'),
  hasGoogleMailTools: toolIds.has('gmail_search') || toolIds.has('gmail_draft_create')
    || toolIds.has('gmail_accounts_list'),
  hasConnectedMailboxTools: ['mailbox_accounts_list', 'mailbox_folders_list', 'mailbox_search', 'mailbox_send',
    'mailbox_read', 'mailbox_mark_read', 'mailbox_organise'].some((id) => toolIds.has(id)),
  hasMicrosoftMailTools: ['m365_accounts_list', 'm365_search', 'm365_thread_read', 'm365_compose', 'm365_send']
    .some((id) => toolIds.has(id)),
  hasMailBridgeTools: toolIds.has('mail_create_ticket') || toolIds.has('mail_send_to_finance')
    || toolIds.has('mail_calendar_rsvp'),
  hasChannelsInboxTools: toolIds.has('channels_inbox_unread') || toolIds.has('channels_threads_list')
    || toolIds.has('channels_mark_read'),
  hasCalendarTools: toolIds.has('calendar_events_list') || toolIds.has('calendar_event_create'),
  hasDelegate: toolIds.has('delegate'),
})

const DELEGATE_LINE = 'For trimmed searches or threads, delegate one reading task per question and use its digest.'
const SELF_LINE = 'Read only the messages needed to answer.'
/**
 * At most one block, appended to the system prompt. Absent entirely for an
 * agent with no mailbox or calendar tools, so an ordinary agent's prompt is
 * byte-identical to before.
 */
export const buildMailboxRoutingBlock = (
  facts: MailboxRoutingFacts,
): string | null => {
  const hasMail = Boolean(
    facts.hasGoogleMailTools
    || facts.hasConnectedMailboxTools
    || facts.hasMicrosoftMailTools
    || facts.hasMailBridgeTools,
  )
  if (!hasMail && !facts.hasCalendarTools && !facts.hasChannelsInboxTools) return null

  const lines: string[] = []
  if (hasMail || facts.hasCalendarTools) {
    lines.push('Mailbox and calendar:')
  }
  if (hasMail) {
    lines.push(facts.hasDelegate ? DELEGATE_LINE : SELF_LINE)
    lines.push('Return private email only to the requester or their chosen room.')
    lines.push('Ask for explicit confirmation before copying personal email content or attachments into shared Docs (`confirmSharedSpace: true`), Projects (`confirmSharedProject: true`), or Finance (`confirmSharedFinance: true`).')
    if (facts.hasMicrosoftMailTools) {
      lines.push('For Microsoft 365 mail use `m365_accounts_list`, `m365_folders_list`, `m365_search`, `m365_thread_read`, `m365_attachment_read`, `m365_attachment_save`, and `m365_organise`.')
      if (facts.hasM365ComposeTool) {
        lines.push('Use `m365_compose` with rich Markdown and an optional `documentIds` or `forwardedAttachments` selection to stage a Microsoft draft card before `m365_send`.')
      }
    }
    if (facts.hasMailBridgeTools) {
      lines.push('Use `mail_create_ticket`, `mail_send_to_finance`, and `mail_calendar_rsvp` for cross-workspace email actions across Gmail, M365, and SMTP/IMAP accounts (including `/channels/inbox/mail/...` handoffs).')
    }
    if (facts.hasComposeTool) {
      if (facts.hasGoogleMailTools) lines.push('Use mailbox_compose with source:"gmail", accountId and thread reference; do not create or update a provider Gmail draft first.')
      if (facts.hasConnectedMailboxTools) lines.push('For connected mail use mailbox_compose with source:"mailbox", connectionId, original folder, UIDVALIDITY and reply UID. Never assume INBOX.')
      lines.push('Use the form with Send, Edit and Cancel. Human Send authorizes the edited email through Mail directly; '
        + 'do not send again or ask for a second approval. Edit opens Mail; Cancel closes it without a model wake or send.')
    }
  }
  if (facts.hasCalendarTools) {
    lines.push(
      '- For scheduling, check availability before proposing times, and propose'
        + ' times rather than booking straight away unless asked to book.',
    )
  }
  if (facts.hasChannelsInboxTools) {
    lines.push('Channels inbox triage: use `channels_inbox_unread`, `channels_threads_list`, and `channels_mark_read` inside the selected team.')
  }
  return lines.join('\n')
}
