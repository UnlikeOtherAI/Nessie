/**
 * How long a ChatGPT plan challenge and its delegated context live.
 *
 * Nessie Computer refuses a challenge whose expiry is more than 60 seconds
 * ahead of its own clock, and a context more than 15 minutes ahead
 * (`executor/src/chatgpt-profile-authority.ts`, and the Windows service's copy
 * of the same checks). Issued at exactly those bounds, the answer was refused
 * by every computer whose clock ran behind this server by more than the
 * request's round trip: a Mac 56 ms behind could not add a plan at all, and
 * said only that the team had to be connected again.
 *
 * So each lifetime sits inside the computer's bound by a margin for a clock
 * that is behind, and stays long enough for one that is ahead.
 */
export const PERSONAL_CHALLENGE_ACCEPTED_AHEAD_MS = 60_000
export const PERSONAL_CONTEXT_ACCEPTED_AHEAD_MS = 15 * 60_000

/** A computer up to 20 seconds behind, or 40 ahead, still accepts its challenge. */
export const PERSONAL_CHALLENGE_LIFETIME_MS = 40_000
/** A computer up to a minute behind still accepts its context. */
export const PERSONAL_CONTEXT_LIFETIME_MS = 14 * 60_000
