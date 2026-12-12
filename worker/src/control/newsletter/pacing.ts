/**
 * How fast a campaign goes out, and how long each kind of wait is
 * (docs/standards/newsletter.md → "Sending").
 *
 * A team's newsletter leaves through the mailbox its people write from, and
 * those providers count both the rate and the day: Microsoft 365 takes thirty
 * messages a minute from one mailbox, and a day's allowance runs from 300
 * (Outlook.com) and 500 (Gmail) to 2,000 (Google Workspace) and 10,000
 * (Microsoft 365). Twenty a minute keeps under the strictest rate with room
 * for the mail the team writes by hand, and lets a daily ceiling arrive as the
 * provider's own answer — which pauses the campaign — instead of a guess made
 * here about an account nobody here can see. The minute itself is
 * `NEWSLETTER_SEND_INTERVAL_MS`, the queue key every batch is named by.
 */
export const NEWSLETTER_BATCH_SIZE = 20

/**
 * No message is begun later than this after its batch was claimed. A whole
 * batch normally takes well under a minute; the window is what stops a slow
 * server from carrying a claim towards the horizon below.
 */
export const NEWSLETTER_SEND_WINDOW_MS = 90_000

/** One read from the mail server may take this long, as for any mailbox; a longer configured deadline is cut to it. */
export const NEWSLETTER_MAIL_READ_TIMEOUT_MS = 20_000

/**
 * The answer to the body is given a minute. It is the one read that cannot be
 * made good — giving up leaves an email that was probably delivered recorded
 * as failed, and never sent again — and a small host scanning what it was
 * handed can take longer than it takes to say "250" to a recipient.
 *
 * Handing a message over is five reads: the sender, the recipient, DATA, the
 * body's answer and, after a refusal, a reset. A message begun at the end of
 * the window, to a server that answers each in one piece, is therefore
 * answered or abandoned by 90 s + 4 × 20 s + 60 s = 230 s — before its claim
 * is anybody else's to settle. A server that trickles a reply out can take
 * longer, since each piece restarts a read's deadline; then the horizon below
 * settles the row as unknown, and the late answer, when it comes, corrects it
 * (`settleRecipient`). Either way the email is never sent twice.
 */
export const NEWSLETTER_BODY_ANSWER_TIMEOUT_MS = 60_000

/**
 * A claim older than this was left by a worker that is gone. It sits between
 * the longest a live batch ordinarily holds a claim (230 s, above) and the
 * queue's 300 s lock: a job redelivered after its holder was killed finds the
 * dead claims past the horizon within a minute, and settles them instead of
 * waiting behind them (horizontal-scaling invariant 3, "a claim taken before
 * the side effect must have a state").
 */
export const NEWSLETTER_STALE_CLAIM_MS = 240_000

/**
 * A provider that said "not now" is asked again after twice as long as it has
 * been since it last took a message, never sooner than five minutes and never
 * later than six hours: 5, 10, 30, 90, 270 minutes, then every six hours until
 * one is accepted. A rate limit lifts in minutes and the first waits find it;
 * a day's allowance comes back over a day, and the ceiling keeps a mailbox
 * that goes on refusing down to four sign-ins a day. Nothing is remembered to
 * do this — the time since the last accepted message is the count of repeats.
 */
export const NEWSLETTER_MIN_PAUSE_MS = 5 * 60_000
export const NEWSLETTER_MAX_PAUSE_MS = 6 * 60 * 60_000

export const newsletterPauseMs = (sinceLastAcceptedMs: number): number =>
  Math.min(NEWSLETTER_MAX_PAUSE_MS, Math.max(NEWSLETTER_MIN_PAUSE_MS, 2 * sinceLastAcceptedMs))

/**
 * A mailbox that is gone, disconnected or waiting to be reconnected is looked
 * at again this often. The look is a row read, never a sign-in, so it costs
 * the provider nothing and a reconnected mailbox resumes its campaign soon.
 */
export const NEWSLETTER_SENDER_RECHECK_MS = 10 * 60_000

/**
 * This many recipients refused in a row, with none accepted between, is a
 * server refusing the sender rather than three bad addresses: the campaign
 * pauses instead of working through the list being told no.
 */
export const NEWSLETTER_REFUSALS_IN_A_ROW = 3

/**
 * A campaign that has lost its job is given one again at most this often. A
 * job that fails every time — content that no longer parses, a deployment
 * missing an address — is retried once a horizon, not once a sweep.
 */
export const NEWSLETTER_STALLED_AFTER_MS = 10 * 60_000

/** How often each worker looks for scheduled campaigns that are due and for stalled ones. */
export const NEWSLETTER_SWEEP_INTERVAL_MS = 60_000

/** A separate, short notification sweep can hit the 07:00 local delivery minute. */
export const NEWSLETTER_SUBSCRIBER_NOTIFICATION_SWEEP_INTERVAL_MS = 15_000

/** Email batches have their own guard so SMTP cannot hold up notifications. */
export const NEWSLETTER_SUBSCRIBER_EMAIL_SWEEP_INTERVAL_MS = 60_000

/**
 * A signup's confirmation email that could not be handed over — a mail
 * server's "not now", a connection that failed, a mailbox that needs a person
 * — and a consent write the CRM did not answer are tried again after a minute,
 * then two, four and so on, never more than six hours apart, for one day
 * (docs/standards/newsletter-signup-forms.md).
 */
export const SIGNUP_RETRY_FIRST_MS = 60_000
export const SIGNUP_RETRY_MAX_MS = 6 * 60 * 60_000
export const SIGNUP_RETRY_FOR_MS = 24 * 60 * 60_000

const signupRetryStepMs = (attempt: number): number =>
  Math.min(SIGNUP_RETRY_MAX_MS, SIGNUP_RETRY_FIRST_MS * 2 ** Math.max(0, attempt - 1))

/**
 * The wait after the job's `attempt`-th try, or null once a day of waiting is
 * spent. The queue counts the tries (`QueueJob.attempt`), so nothing is
 * stored to do this; the last wait is cut to what is left of the day.
 */
export const newsletterSignupRetryMs = (attempt: number): number | null => {
  let waited = 0
  for (let tried = 1; tried < attempt; tried += 1) waited += signupRetryStepMs(tried)
  const left = SIGNUP_RETRY_FOR_MS - waited
  return left > 0 ? Math.min(signupRetryStepMs(attempt), left) : null
}

/**
 * A signup claimed longer ago than this was left by a worker that is gone,
 * and the next job may take it over. One message on one connection — the
 * dial, the greeting, the sign-in and the message's own steps, each read cut
 * to `NEWSLETTER_MAIL_READ_TIMEOUT_MS` — is answered or abandoned well inside it.
 */
export const SIGNUP_CONFIRMATION_STALE_CLAIM_MS = 5 * 60_000

/** An expired signup is forgotten when nothing has written to it for this long. */
export const SIGNUP_EXPIRED_KEPT_DAYS = 90

/** How many signups one sweep pass expires, and how many it forgets: bounded statements, every minute. */
export const SIGNUP_SWEEP_BATCH = 500
