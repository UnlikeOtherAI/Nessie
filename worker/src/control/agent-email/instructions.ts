/**
 * The authorized instructions Jev reads when it decides whether a received
 * email wakes the agent, and that the woken run must still find unchanged:
 * the mailbox's own "When an email arrives" text first, then the agent's saved
 * operating instructions. Admission records this exact string, and every later
 * fence compares against it, so an edit to either revokes an admitted wake.
 */
export const mailboxInstructions = (mailbox: {
  incomingInstructions: string | null; agent: { systemPrompt: string | null }
}): string => [
  mailbox.incomingInstructions?.trim()
    ? `When an email arrives:\n${mailbox.incomingInstructions.trim()}` : '',
  mailbox.agent.systemPrompt ?? '',
].filter((part) => part.trim()).join('\n\n')
