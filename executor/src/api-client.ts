import type {
  ExecutorCommandAttachment,
  ExecutorDaemonCommandPollRequest,
  ExecutorDaemonCommandPollResponse,
  ExecutorCommandReceipt,
  ExecutorDaemonCommandAttachmentResponse,
  ExecutorSessionViewExchange,
  ExecutorSessionViewRequest,
} from '@nessie/schemas'
import type { BrowserCookieImportOffer } from './browser-cookie-import-bridge.js'

type ApiError = { error?: { code?: string; message?: string } }

/** Every daemon request's deadline, unless the request carries its own. */
export const EXECUTOR_API_REQUEST_TIMEOUT_MS = 15_000

const normalizeUrl = (baseUrl: string, path: string): string =>
  `${baseUrl.replace(/\/$/, '')}${path}`

export class ExecutorApiError extends Error {
  readonly code?: string
  readonly status?: number

  constructor(message: string, options: { code?: string; status?: number } = {}) {
    super(message)
    this.name = 'ExecutorApiError'
    this.code = options.code
    this.status = options.status
  }
}

export type ExecutorApiClient = {
  exchangeSessionViews: (baseUrl: string, input: ExecutorSessionViewExchange) =>
    Promise<{ requests: ExecutorSessionViewRequest[] }>
  pairing: (
    baseUrl: string, action: 'start' | 'poll' | 'confirm' | 'cancel' | 'connection' | 'sign-off', input: unknown,
  ) => Promise<unknown>
  personalChatgpt: (
    baseUrl: string, action: 'challenge' | 'delegate' | 'disconnect', input: unknown,
  ) => Promise<unknown>
  cancelPending: () => void
  claim: (baseUrl: string, input: { challenge: string; executorId: string; signature: string }) =>
    Promise<{ connectionEpoch: string; status: string }>
  heartbeat: (
    baseUrl: string,
    input: { connectionEpoch: string; executorId: string; observedAt: string; signature: string },
  ) => Promise<{
    connectionEpoch: string; status: string; codingSessionClose?: unknown; existingSessionsAllowed?: boolean
  }>
  pollCommand: (
    baseUrl: string,
    input: Omit<ExecutorDaemonCommandPollRequest, 'executorId'> & { executorId: string },
  ) => Promise<ExecutorDaemonCommandPollResponse>
  recordCommandReceipt: (
    baseUrl: string,
    input: {
      connectionEpoch: string
      executorId: string
      receipt: ExecutorCommandReceipt
      result?: Record<string, unknown>
      signature: string
    },
  ) => Promise<{ recorded: boolean }>
  /**
   * One image of a command's result, before its receipt. It carries its own
   * deadline, because an upload's time grows with its size.
   */
  uploadCommandAttachment: (
    baseUrl: string,
    input: {
      attachment: ExecutorCommandAttachment
      connectionEpoch: string
      dataBase64: string
      executorId: string
      signature: string
    },
    options: { timeoutMs: number },
  ) => Promise<ExecutorDaemonCommandAttachmentResponse>
  issueChallenge: (baseUrl: string, executorId: string) =>
    Promise<{ challenge: string; expiresAt: string }>
  localInferenceHost: (
    baseUrl: string,
    input: { connectionEpoch: string; executorId: string; observedAt: string; signature: string },
  ) => Promise<{ connectionEpoch: string; hostId: string; organizationId: string }>
  pollBrowserCookieImport: (
    baseUrl: string,
    input: { connectionEpoch: string; executorId: string; observedAt: string; signature: string },
  ) => Promise<{ offer: BrowserCookieImportOffer | null }>
  submitDescriptor: (
    baseUrl: string,
    input: { connectionEpoch: string; descriptor: unknown; executorId: string },
  ) => Promise<{ reviewStatus: string; revision: number }>
  submitEnrollment: (
    baseUrl: string,
    input: unknown,
  ) => Promise<{ executorId: string; fingerprint: string }>
  uploadBrowserCookieImport: (
    baseUrl: string,
    input: {
      connectionEpoch: string
      cookies: unknown
      executorId: string
      payloadDigest: string
      requestId: string
      selectedOrigins: string[]
      signature: string
      submittedAt: string
    },
  ) => Promise<{ status: 'imported' }>
}

export const createExecutorApi = (options: {
  fetchImpl?: typeof fetch
  requestTimeoutMs?: number
} = {}): ExecutorApiClient => {
  const fetchImpl = options.fetchImpl ?? fetch
  const requestTimeoutMs = options.requestTimeoutMs ?? EXECUTOR_API_REQUEST_TIMEOUT_MS
  if (!Number.isFinite(requestTimeoutMs) || requestTimeoutMs <= 0) {
    throw new Error('Executor API request timeout must be positive and finite.')
  }
  const pending = new Set<AbortController>()

  const post = async <T>(
    baseUrl: string,
    path: string,
    body: unknown,
    timeoutMs = requestTimeoutMs,
  ): Promise<T> => {
    const controller = new AbortController()
    pending.add(controller)
    const timeout = setTimeout(() => controller.abort('deadline'), timeoutMs)
    try {
      const response = await fetchImpl(normalizeUrl(baseUrl, path), {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
        signal: controller.signal,
      })
      let payload: { data?: T } & ApiError
      try {
        payload = await response.json() as { data?: T } & ApiError
      } catch {
        throw new ExecutorApiError(`Executor API returned an invalid response (${response.status}).`, {
          status: response.status,
        })
      }
      if (!response.ok || payload.data === undefined) {
        throw new ExecutorApiError(
          payload.error?.message ?? `Executor API request failed (${response.status}).`,
          { code: payload.error?.code, status: response.status },
        )
      }
      return payload.data
    } catch (error) {
      if (controller.signal.aborted) {
        const timedOut = controller.signal.reason === 'deadline'
        throw new ExecutorApiError(
          timedOut ? 'Executor API request timed out.' : 'Executor API request was cancelled.',
          { code: timedOut ? 'EXECUTOR_API_TIMEOUT' : 'EXECUTOR_API_CANCELLED' },
        )
      }
      throw error
    } finally {
      clearTimeout(timeout)
      pending.delete(controller)
    }
  }

  return {
    exchangeSessionViews: (baseUrl, input) => post(baseUrl, '/api/executor-daemon/session-views', input),
    pairing: (baseUrl, action, input) => post(baseUrl, `/api/executor-pairing/${action}`, input),
    personalChatgpt: (baseUrl, action, input) => post(baseUrl,
      action === 'challenge' ? '/api/local-inference/daemon/personal-challenge'
        : action === 'delegate' ? '/api/local-inference/daemon/personal-delegation'
          : '/api/local-inference/daemon/personal-disconnect', input),
    cancelPending: () => {
      for (const controller of pending) controller.abort('cancelled')
    },
    claim: (baseUrl, input) => post(baseUrl, '/api/executor-daemon/claim', input),
    heartbeat: (baseUrl, input) => post(baseUrl, '/api/executor-daemon/heartbeat', input),
    pollCommand: (baseUrl, input) => post(baseUrl, '/api/executor-daemon/commands/poll', input),
    recordCommandReceipt: (baseUrl, input) =>
      post(baseUrl, '/api/executor-daemon/commands/receipt', input),
    uploadCommandAttachment: (baseUrl, input, options) =>
      post(baseUrl, '/api/executor-daemon/commands/attachment', input, options.timeoutMs),
    issueChallenge: (baseUrl, executorId) =>
      post(baseUrl, '/api/executor-daemon/challenge', { executorId }),
    localInferenceHost: (baseUrl, input) =>
      post(baseUrl, '/api/local-inference/daemon/executor-host', input),
    pollBrowserCookieImport: (baseUrl, input) =>
      post(baseUrl, '/api/executor-daemon/browser-cookie-imports/pending', input),
    submitDescriptor: (baseUrl, input) => post(baseUrl, '/api/executor-daemon/descriptor', input),
    submitEnrollment: (baseUrl, input) => post(baseUrl, '/api/executor-enrollments/submit', input),
    uploadBrowserCookieImport: (baseUrl, input) =>
      post(baseUrl, '/api/executor-daemon/browser-cookie-imports/upload', input),
  }
}

export const executorApi = createExecutorApi()
