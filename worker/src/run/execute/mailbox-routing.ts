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

const DELEGATE_LINE =
  '- A mailbox is bigger than a turn. When a search or a thread comes back'
  + ' trimmed, do not narrow the query just to see the rest and do not page'
  + ' through it here — delegate the reading to a sub-agent and work from the'
  + ' digest it returns. One sub-agent per question, not per message.'

const SELF_LINE =
  '- Read narrowly. Ask for the smallest set of messages that answers the'
  + ' question, rather than pulling a mailbox in and sorting it here.'

// The shared form names the resource explicitly; the run must actually hold it.
const GOOGLE_COMPOSE_LINE =
  '- To propose a Gmail reply, call mailbox_compose with source:"gmail", accountId and the thread reference.'
  + ' It posts the email form with Send, Edit and Cancel. Do not replace it with prose or a raw tool-approval panel.'
  + ' The form is the draft suggestion; do not create or update a provider Gmail draft first.'
  + ' Human Send authorizes the edited email through Mail directly; do not send again or ask for a second approval.'
  + ' Edit lets the person finish it in Mail. Cancel closes it without a model wake or send.'

const CONNECTED_COMPOSE_LINE =
  '- To propose a connected-mailbox reply, call mailbox_compose with source:"mailbox", connectionId, exact folder,'
  + ' UIDVALIDITY and reply UID from its read. UIDs from another folder must never be reinterpreted as INBOX.'
  + ' It posts the email form with Send, Edit and Cancel. Do not replace it with prose or a raw tool-approval panel.'
  + ' Human Send authorizes the edited email through Mail directly; do not send again or ask for a second approval.'
  + ' Edit lets the person finish it in Mail. Cancel closes it without a model wake or send.'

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
    lines.push(
      '- Email you read belongs to the person who asked. Answer them with it;'
        + ' do not repeat its contents into a room they did not choose.',
    )
    if (facts.hasComposeTool && facts.hasGoogleMailTools) lines.push(GOOGLE_COMPOSE_LINE)
    if (facts.hasComposeTool && facts.hasConnectedMailboxTools) lines.push(CONNECTED_COMPOSE_LINE)
  }
  if (facts.hasCalendarTools) {
    lines.push(
      '- For scheduling, check availability before proposing times, and propose'
        + ' times rather than booking straight away unless asked to book.',
    )
  }
  return lines.join('\n')
}
