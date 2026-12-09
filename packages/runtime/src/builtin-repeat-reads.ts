// Reads whose repeat in the same run answers from the run's saved copy
// (worker `work-receipts.ts`; docs/standards/working-context.md#work-log-and-plan).
// The worker strips `fresh` before the tool runs.

export const REPEAT_READ_FRESH_PROPERTY = {
  fresh: {
    type: 'boolean',
    description: 'Fetch again instead of answering from the copy this run already saved.',
  },
} as const

/** The sentence each repeatable read adds to its description. */
export const repeatReadSentence = (what: string): string =>
  ` ${what} again in this run answers from the saved copy, with when it was fetched; pass fresh: true to fetch it anew.`
