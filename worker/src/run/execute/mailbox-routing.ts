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
  hasComposeTool?: boolean
  hasCalendarTools: boolean
  hasDelegate: boolean
}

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
  const hasMail = facts.hasGoogleMailTools || facts.hasConnectedMailboxTools
  if (!hasMail && !facts.hasCalendarTools) return null

  const lines = ['Mailbox and calendar:']
  if (hasMail) {
    lines.push(facts.hasDelegate ? DELEGATE_LINE : SELF_LINE)
    lines.push('Return private email only to the requester or their chosen room.')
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
  return lines.join('\n')
}
