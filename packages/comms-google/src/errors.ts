/**
 * Typed error surface for the Gmail connector. Every failure the connector can
 * raise is one of these, so the worker (and tests) can distinguish a transient
 * rate-limit from a fatal request, an expired history cursor that needs a
 * bounded resync, and a credential that can no longer be refreshed.
 *
 * No token material is ever placed in a message or property here.
 */

import { SyncCursorExpiredError } from '@nessie/comms-connect'

/** A Gmail/OAuth HTTP failure, tagged retryable vs fatal. */
export class GmailApiError extends Error {
  readonly status: number

  readonly retryable: boolean

  readonly reason?: string

  /** Google's machine reason (`error.errors[].reason` / `error.status`). */
  readonly code?: string

  /**
   * The call failed because the token lacks a required scope, not because the
   * caller is going too fast. Callers turn this into a request to grant the
   * capability rather than a retry — the two share HTTP 403.
   */
  readonly scopeMissing: boolean

  /**
   * The call failed because Gmail is not enabled on this Google account
   * (HTTP 400 `failedPrecondition` / `FAILED_PRECONDITION`). Retrying will
   * never succeed; sync workers disable `gmail.read` on the connection instead
   * of dead-lettering every sweep.
   */
  readonly mailServiceUnavailable: boolean

  constructor(params: {
    status: number
    retryable: boolean
    operation: string
    reason?: string
    code?: string
    scopeMissing?: boolean
    mailServiceUnavailable?: boolean
  }) {
    super(
      `[comms-google] ${params.operation} failed with status ${params.status}`
        + (params.reason ? ` (${params.reason})` : ''),
    )
    this.name = 'GmailApiError'
    this.status = params.status
    this.retryable = params.retryable
    this.reason = params.reason
    this.code = params.code
    this.scopeMissing = params.scopeMissing ?? false
    this.mailServiceUnavailable = params.mailServiceUnavailable ?? false
  }
}

/**
 * The stored Gmail `historyId` is older than the mailbox's retained history
 * window, so `users.history.list` returned 404. The worker must run a bounded
 * resync (re-seed the baseline `historyId` and back-fill the recent window)
 * rather than silently dropping the missed messages.
 */
export class GmailHistoryExpiredError extends SyncCursorExpiredError {
  readonly emailAddress: string

  readonly staleHistoryId: string

  constructor(emailAddress: string, staleHistoryId: string) {
    super(
      '[comms-google] stored historyId is expired; a bounded resync is required',
    )
    this.name = 'GmailHistoryExpiredError'
    this.emailAddress = emailAddress
    this.staleHistoryId = staleHistoryId
  }
}

/**
 * The refresh grant was rejected (`invalid_grant`): the user revoked access or
 * the refresh token is no longer valid. The connection must move to
 * `needs_reauthorization`; retrying will not help.
 */
export class GmailReauthorizationRequiredError extends Error {
  readonly needsReauthorization = true

  constructor(reason?: string) {
    super(
      '[comms-google] credential can no longer be refreshed; reauthorization required'
        + (reason ? ` (${reason})` : ''),
    )
    this.name = 'GmailReauthorizationRequiredError'
  }
}
