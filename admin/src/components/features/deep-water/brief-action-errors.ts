import { ApiClientError } from '@nessie/client-core'
import {
  DEEP_WATER_BRIEF_ERROR_CODES,
  DeepWaterResearchReadinessStateSchema,
} from '@nessie/schemas'
import { readinessCopy } from './research-presentation'
import { deepWaterText } from './deep-water-text'

/**
 * What a person reads when the brief API refuses their action outright
 * (nessie.md §7.1's synchronous errors), and what the dialog does about it.
 * Errors DeepWater returns later arrive on the brief itself as
 * `pendingAction.error` with Nessie's own words, so they are not here.
 */

/** The action that was refused: a refusal's remedy depends on what was asked. */
export type BriefAction = 'create' | 'reply' | 'start' | 'cancel' | 'deliver'

export type BriefActionFailure = {
  message: string
  /**
   * The brief the dialog holds is stale: fetch it again. A revision conflict
   * then rebases the person's unsent edits onto the new brief.
   */
  refetch: boolean
  /** Sending the same thing again could succeed (a lost or failed connection). */
  retrySameAction: boolean
}

const codes = DEEP_WATER_BRIEF_ERROR_CODES

/**
 * Why DeepWater refused as not ready, in the words the readiness screen uses
 * for this viewer: a team owner is told to turn it on or update it, anyone
 * else to ask a team owner. The refusal also refetches the products list
 * (the facades' `onDeepWaterActionError`), so a dialog still holding a stale
 * "ready" verdict gives way to the readiness screen and its way forward.
 */
const readinessReason = (details: unknown, viewerIsOrganizationAdmin: boolean): string | null => {
  const reason = (details as { reason?: unknown } | null | undefined)?.reason
  const parsed = DeepWaterResearchReadinessStateSchema.safeParse(reason)
  return parsed.success && parsed.data !== 'ready' ? readinessCopy(parsed.data, viewerIsOrganizationAdmin).message : null
}

/**
 * No answer came back — the connection dropped, or the request timed out. The
 * request may still have reached Nessie and been recorded, so this never
 * says it did not; trying again reuses its key, so it is never done twice.
 * Worded at use, in the language the person is reading.
 */
const noAnswer = (): string => deepWaterText('brief.noAnswer')

/**
 * `DEEP_WATER_BRIEF_BUSY` means something different for each action: a reply
 * or Start waits for DeepWater to finish with the last change to the brief,
 * while a cancel waits for DeepWater to finish opening the brief — before
 * then there is nothing it could name to stop.
 */
const BUSY_COPY: Record<BriefAction, string> = {
  cancel: deepWaterText('brief.busyCancel'),
  create: deepWaterText('brief.busy'),
  deliver: deepWaterText('brief.busy'),
  reply: deepWaterText('brief.busyReply'),
  start: deepWaterText('brief.busyReply'),
}

/** `viewerIsOrganizationAdmin`: the session's owner role, which decides a not-ready refusal's remedy. */
export const briefActionFailure = (
  error: unknown,
  action: BriefAction,
  viewerIsOrganizationAdmin: boolean,
): BriefActionFailure => {
  if (!(error instanceof ApiClientError)) {
    return { message: noAnswer(), refetch: false, retrySameAction: true }
  }
  const refuse = (message: string, refetch = false): BriefActionFailure => ({
    message,
    refetch,
    retrySameAction: false,
  })
  switch (error.code) {
    case codes.BRIEF_REVISION_CONFLICT:
      // The rebase notice says what DeepWater changed; this says only what to do.
      return refuse(deepWaterText('brief.changed'), true)
    case codes.BRIEF_BUSY:
      return refuse(BUSY_COPY[action], true)
    case codes.BRIEF_NOT_EDITABLE:
      return refuse(deepWaterText('brief.notEditable'), true)
    case codes.BRIEF_INCOMPLETE:
      return refuse(deepWaterText('brief.incomplete'))
    case codes.BRIEF_THREAD_FORBIDDEN:
      return refuse(deepWaterText('brief.threadForbidden'))
    case codes.TEAM_MISMATCH:
      return refuse(deepWaterText('brief.teamMismatch'))
    case codes.NOT_READY:
      return refuse(readinessReason(error.details, viewerIsOrganizationAdmin) ?? deepWaterText('brief.notReady'))
    case codes.RESEARCH_NOT_FOUND:
      return refuse(deepWaterText('brief.notAvailable'), true)
    case codes.RUN_NOT_CANCELLABLE:
      return refuse(deepWaterText('brief.cannotCancel'), true)
    case codes.DELIVERY_NOT_BLOCKED:
      return refuse(deepWaterText('brief.noRetry'), true)
    case 'SECRET_INTERCEPTED':
      return refuse(deepWaterText('brief.secret'))
    case 'THREAD_NOT_FOUND':
      return refuse(deepWaterText('brief.threadMissing'))
    case 'INVALID_RESPONSE':
      // The server took the action but its answer could not be read. Sending
      // the same thing again reuses its key, so it is answered as a replay,
      // never done twice; the fresh read shows where it stands.
      return {
        message: deepWaterText('brief.unreadableAnswer'),
        refetch: true,
        retrySameAction: true,
      }
    default:
      return error.status >= 500
        ? { message: deepWaterText('brief.tryAgain'), refetch: false, retrySameAction: true }
        : refuse(deepWaterText('brief.couldNotDo'), true)
  }
}

/**
 * The new-brief form's reading of a failure. A lost answer, or one that could
 * not be read, may have opened a brief the form has nothing of yet, so it is
 * not told "here is where it stands": pressing the button again reuses the key
 * — kept in the form's draft, so closing the dialog or reloading keeps it too —
 * and the same brief answers.
 */
export const newBriefFailure = (error: unknown, viewerIsOrganizationAdmin: boolean): BriefActionFailure => {
  const read = briefActionFailure(error, 'create', viewerIsOrganizationAdmin)
  if (!(error instanceof ApiClientError)) {
    return {
      ...read,
      message: deepWaterText('brief.newNoAnswer'),
    }
  }
  if (error.code !== 'INVALID_RESPONSE') return read
  return {
    message: deepWaterText('brief.newUnreadable'),
    refetch: false,
    retrySameAction: true,
  }
}
