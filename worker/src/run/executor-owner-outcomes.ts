/**
 * The computer's owner's answers, in plain words (contract §11.4).
 *
 * The daemon refuses work the owner paused, declined, left unanswered or
 * stopped with a code and the program it concerns. Those are the owner's
 * decisions, not program output and not the model's mistake: the model reads
 * one Nessie-authored sentence it can pass on, never the raw document framed
 * as untrusted output, and none of them counts toward the circuit breaker.
 */

const program = (document: Record<string, unknown>, args: Record<string, unknown>): string | null => {
  const named = [document.program, args.program].find((value) => typeof value === 'string' && value.trim())
  if (typeof named !== 'string') return null
  const rest = Array.isArray(args.args) && named === args.program
    ? args.args.filter((value): value is string => typeof value === 'string') : []
  return [named.trim(), ...rest].join(' ').slice(0, 120)
}

const quoted = (name: string | null): string => (name ? `\`${name}\`` : 'this program')

/** The sentence for an owner's answer, or null when the document is anything else. */
export const describeExecutorOwnerOutcome = (
  document: Record<string, unknown>, args: Record<string, unknown> = {},
): string | null => {
  if (document.success === true) return null
  const name = program(document, args)
  switch (document.code) {
    case 'EXECUTOR_OWNER_PAUSED':
      return 'The computer\'s owner has paused this team on the computer, so nothing ran. '
        + 'Tell the person; it can run once the owner resumes it.'
    case 'EXECUTOR_SESSION_STOPPED':
      return 'The computer\'s owner stopped this agent\'s work on the computer. Do not try again there; '
        + 'tell the person what was left unfinished.'
    case 'EXECUTOR_COMMAND_DENIED':
      if (document.reason === 'owner_declined') {
        return `The computer's owner did not allow ${quoted(name)} to run. Do not ask again; tell the person.`
      }
      if (document.reason === 'owner_did_not_answer') {
        return `The computer's owner did not answer the request to allow ${quoted(name)} in time, so it did not run. `
          + 'Tell the person they can allow it on the computer and ask you again.'
      }
      return null
    default:
      return null
  }
}

/** Whether a result is one of the owner's answers above. */
export const isExecutorOwnerOutcome = (document: Record<string, unknown>): boolean =>
  describeExecutorOwnerOutcome(document) !== null
