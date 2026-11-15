import * as Sentry from '@sentry/browser'

export type ExternalAuthStage = 'switch' | 'reconcile' | 'address' | 'handoff' | 'provider-launch'
export type ExternalAuthReason = 'retry' | 'session-required' | 'target-unavailable'
const SESSION_CODES = new Set(['NO_REFRESH_TOKEN', 'INVALID_REFRESH_TOKEN', 'UOA_SESSION_REQUIRED', 'HANDOFF_SESSION_INVALID',
  'TEAM_SWITCH_REAUTH_REQUIRED', 'AUTH_REQUIRED'])
const TARGET_CODES = new Set(['TEAM_NOT_FOUND', 'TEAM_NOT_UOA_LINKED', 'TEAM_NOT_AVAILABLE',
  'HANDOFF_TARGET_UNAVAILABLE', 'HANDOFF_TARGET_INVALID'])
const CODES = new Set([...SESSION_CODES, 'INTERACTION_REQUIRED', 'UOA_AUTHORIZATION_UNAVAILABLE',
  'TEAM_NOT_FOUND', 'TEAM_NOT_UOA_LINKED', 'HANDOFF_FAILED', 'HANDOFF_TARGET_UNAVAILABLE', 'HANDOFF_TARGET_INVALID',
  'TEAM_SWITCH_REAUTH_REQUIRED', 'SSO_TEAM_REAUTH_REQUIRED', 'TEAM_SWITCH_CONFLICT',
  'TEAM_SWITCH_UNAVAILABLE', 'TEAM_NOT_AVAILABLE'])

export class ExternalAuthLaunchError extends Error {
  constructor(readonly stage: ExternalAuthStage, readonly reason: ExternalAuthReason) {
    super('External sign-in could not start.')
  }
}

/** Never forward exception text, URLs, or caller-controlled codes to diagnostics. */
export const externalAuthFailureFields = (error: unknown) => {
  const value = error && typeof error === 'object' ? error as { code?: unknown; status?: unknown } : {}
  return {
    code: typeof value.code === 'string' && CODES.has(value.code) ? value.code : 'UNKNOWN',
    ...(typeof value.status === 'number' && Number.isInteger(value.status)
      && value.status >= 100 && value.status <= 599 ? { http_status: value.status } : {}),
  }
}

export const createExternalAuthAttempt = () => {
  const now = () => { try { return performance.now() } catch { return 0 } }
  const started = now()
  let attemptId: string | undefined
  try { attemptId = crypto.randomUUID() } catch { /* Missing diagnostics must not prevent sign-in. */ }
  let stage: ExternalAuthStage = 'provider-launch'
  let terminal: ExternalAuthLaunchError | undefined
  const record = (callback: () => void) => { try { callback() } catch { /* Diagnostics cannot prevent sign-in. */ } }
  let sourceDisposition = 'unknown'
  const data = () => ({ ...(attemptId ? { attempt_id: attemptId } : {}), stage,
    elapsed_ms: Math.max(0, Math.round(now() - started)),
    source_disposition: sourceDisposition })
  let original: ReturnType<typeof externalAuthFailureFields> | undefined
  return {
    observe: (next: ExternalAuthStage, error?: unknown, cannotCarry = false) => {
      stage = next
      let fields: ReturnType<typeof externalAuthFailureFields>
      try { fields = externalAuthFailureFields(error) } catch { fields = { code: 'UNKNOWN' } }
      if (next === 'switch') original = fields
      if (cannotCarry || SESSION_CODES.has(fields.code)) sourceDisposition = 'source-cannot-carry'
      record(() => Sentry.addBreadcrumb({ category: 'external-auth', message: 'Recovery outcome',
        data: { ...data(), ...fields, source_disposition: sourceDisposition } }))
    },
    stage: (next: ExternalAuthStage) => {
      stage = next
      record(() => Sentry.addBreadcrumb({ category: 'external-auth', message: 'Launch stage', data: data() }))
    },
    fail: (error: unknown): ExternalAuthLaunchError => {
      if (terminal) return terminal
      let fields: ReturnType<typeof externalAuthFailureFields>
      try { fields = externalAuthFailureFields(error) } catch { fields = { code: 'UNKNOWN' } }
      terminal = error instanceof ExternalAuthLaunchError ? error : new ExternalAuthLaunchError(stage,
        SESSION_CODES.has(fields.code) ? 'session-required'
          : TARGET_CODES.has(fields.code) ? 'target-unavailable' : 'retry')
      if (SESSION_CODES.has(fields.code) || terminal.reason === 'session-required') {
        sourceDisposition = 'source-cannot-carry'
      }
      if (fields.code !== 'INTERACTION_REQUIRED'
        && !(typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError')) {
        record(() => Sentry.captureMessage('External sign-in launch failed', {
          level: 'warning', extra: { ...data(), stage: terminal?.stage, ...fields, reason: terminal?.reason,
            source_disposition: sourceDisposition, ...(original ? { switch_code: original.code,
              ...(original.http_status ? { switch_http_status: original.http_status } : {}) } : {}) },
        }))
      }
      return terminal
    },
  }
}

export type ExternalAuthAttempt = ReturnType<typeof createExternalAuthAttempt>
