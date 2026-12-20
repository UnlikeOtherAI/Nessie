import type { RunContext } from './types.js'

/**
 * A run confined to its own input: it answers from what it was given and what
 * its own tools read, never from the conversation around it
 * (docs/standards/email-trigger-replies.md forbids foreign context). An
 * automatic email reply, Sentry triage, a customer's reply, an untrusted
 * event's wake, a customer service and a delegated child, which has its own
 * brief. Such a run recalls nothing automatically (`run-setup.ts`) and is not
 * told where its conversation sits (`hearsConversationPlace`): one rule for
 * both, so the two can never disagree about which runs are confined.
 */
export const confinedToOwnInput = (
  context: Pick<RunContext, 'emailTriggerReply' | 'sentryTriageScope' | 'run'>,
  admission: { clientsReply: boolean; confined: boolean },
): boolean => admission.clientsReply || admission.confined || Boolean(context.emailTriggerReply)
  || Boolean(context.sentryTriageScope) || Boolean(context.run.delegationInvocationId)
