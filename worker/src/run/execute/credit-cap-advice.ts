/**
 * The run's credit cap, told to the model as advice.
 *
 * A cap a person sets (per message, per computer run, or the agent's default)
 * never holds, refuses or stops paid work
 * (docs/standards/tech-and-run-budgets.md → "Credit caps are advice"). The run
 * hears it once, beside the other per-run facts, so it can choose a lighter
 * path; it never learns a running total, because customer credits are rated by
 * UnlikeOtherAI and Nessie does not convert tokens or estimates into credits.
 */
export const creditCapAdvice = (limitCredits: string | null | undefined): string | null =>
  limitCredits === null || limitCredits === undefined ? null
    : `The person who started this run asked it to stay within about ${limitCredits} credits. `
      + 'Treat that as guidance, not a limit: choose economical steps and models where they serve the task '
      + 'equally well, and finish the work. If doing it well needs clearly more, carry on and say so briefly '
      + 'in your reply.'
