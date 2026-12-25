import {
  ApiErrorSchema,
  createApiResponseSchema,
  type ApiResponse,
} from '@nessie/schemas'
import { z } from 'zod'

import { isAdmissionRefusal, type AdmissionRecovery } from './request-admission.js'

/** A response data schema supplied by the domain that owns the endpoint. */
export type ApiResponseDataSchema<TData> = {
  readonly responseBody?: 'direct'
  safeParse: (input: unknown) =>
    | { data: TData; success: true }
    | { error: { flatten: () => unknown }; success: false }
}

/** Opt in only for endpoints whose successful JSON body is the record itself. */
export const directResponse = <TData>(schema: ApiResponseDataSchema<TData>): ApiResponseDataSchema<TData> => ({
  responseBody: 'direct',
  safeParse: (input) => schema.safeParse(input),
})

export type ApiClient = {
  // `body` exists for the one DELETE that says why: removing a ticket file
  // carries an optional reason (`RemoveTaskAttachmentBody`).
  delete: <TData>(path: string, body?: unknown, options?: { signal?: AbortSignal }) => Promise<TData>
  get: <TData>(path: string, schema?: ApiResponseDataSchema<TData>, headers?: Record<string, string>) => Promise<TData>
  /**
   * A GET that keeps the response envelope instead of unwrapping it, for a
   * paged list: `meta` is where the cursors and the total live, and `get`
   * throws them away.
   */
  getPage: <TData>(
    path: string,
    schema?: ApiResponseDataSchema<TData>,
  ) => Promise<ApiResponse<TData>>
  /** A paged search POST also needs its cursor metadata. */
  postPage: <TData>(
    path: string,
    body?: unknown,
    schema?: ApiResponseDataSchema<TData>,
  ) => Promise<ApiResponse<TData>>
  // `headers` exists for the conditional writes the auto-saving editors make:
  // `If-Match: <revision>` is what lets the server refuse a stale save instead
  // of taking the last write (docs/navigation/overview.md → "Drafts").
  patch: <TData>(
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
    schema?: ApiResponseDataSchema<TData>,
  ) =>
    Promise<TData>
  post: <TData>(
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
    schema?: ApiResponseDataSchema<TData>,
    // Preserve the caller lifetime across authentication renewal and dispatch.
    options?: { signal?: AbortSignal },
  ) =>
    Promise<TData>
  put: <TData>(
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
    schema?: ApiResponseDataSchema<TData>,
  ) =>
    Promise<TData>
}

export type ApiClientConfig = {
  // Absolute base URL the host app resolves (e.g. from Vite env on web,
  // from app config on React Native). Trailing slash is normalised away.
  baseUrl: string
  // Bearer token to attach, or null when unauthenticated.
  token: string | null
  // Optional 401 recovery: silently renew the access token (via the refresh
  // cookie) and return the new one, or null if renewal failed. When provided, a
  // 401 triggers a single renew-and-retry before the error surfaces.
  onUnauthorized?: () => Promise<string | null>
  // Optional pre-flight renewal, asked before every first attempt with the
  // bearer about to be sent. Null (synchronously) sends it as it is; a promise
  // is awaited and the bearer it resolves to is sent instead (null keeps the
  // original). It exists for a bearer whose own `exp` has already passed, so
  // the request waits for the one shared renewal instead of paying a 401 first.
  renewBeforeRequest?: (token: string | null) => Promise<string | null> | null
  // Optional request-admission recovery (request-admission.ts): told about
  // every 403 that refuses the bearer itself, it returns the renewed bearer to
  // retry with — used once per request — or null to surface the refusal; and
  // told the bearer of every successful response, which proves it admitted.
  admission?: AdmissionRecovery
}

const normaliseBaseUrl = (baseUrl: string): string => baseUrl.trim().replace(/\/$/, '')

/** A rejected API response with the server's stable error code intact. */
export class ApiClientError extends Error {
  constructor(
    message: string,
    readonly code: string | undefined,
    readonly status: number,
    /**
     * The error envelope's `details`. For a `VALIDATION_ERROR` this is Zod's
     * `flatten()` — `{ formErrors, fieldErrors }` — which is what lets a form
     * put the server's complaint on the field it is about instead of showing
     * one sentence above everything. It was being parsed off the response and
     * dropped here, so no client could reach it. A 409 from a conditional
     * write carries the current revision here too, which is what lets the
     * client offer "take theirs" without a second round trip.
     */
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'ApiClientError'
  }
}

const toApiError = async (response: Response): Promise<ApiClientError> => {
  const text = await response.text()
  if (!text) {
    return new ApiClientError(`${response.status} ${response.statusText}`, undefined, response.status)
  }

  try {
    const parsed = ApiErrorSchema.safeParse(JSON.parse(text))
    if (parsed.success) {
      return new ApiClientError(
        parsed.data.error.message,
        parsed.data.error.code,
        response.status,
        parsed.data.error.details,
      )
    }
  } catch {
    // Fall through to raw body.
  }

  return new ApiClientError(text, undefined, response.status)
}

const responseEnvelope = createApiResponseSchema(z.unknown())

const parseResponseEnvelope = <TData>(
  payload: unknown,
  response: Response,
  schema?: ApiResponseDataSchema<TData>,
): ApiResponse<TData> => {
  const envelope = responseEnvelope.safeParse(schema?.responseBody === 'direct' ? { data: payload } : payload)
  if (!envelope.success) {
    throw new ApiClientError(
      'The server returned an invalid response.',
      'INVALID_RESPONSE',
      response.status,
      envelope.error.flatten(),
    )
  }

  if (!schema) return envelope.data as ApiResponse<TData>

  const data = schema.safeParse(envelope.data.data)
  if (!data.success) {
    throw new ApiClientError(
      'The server returned an invalid response.',
      'INVALID_RESPONSE',
      response.status,
      data.error.flatten(),
    )
  }

  return { data: data.data, ...(envelope.data.meta === undefined ? {} : { meta: envelope.data.meta }) }
}

export const createApiClient = ({
  baseUrl,
  token,
  onUnauthorized,
  renewBeforeRequest,
  admission,
}: ApiClientConfig): ApiClient => {
  const resolvedBaseUrl = normaliseBaseUrl(baseUrl)
  // Mutable so a successful 401 recovery can swap in the renewed token for the
  // retry and any subsequent calls made through this client instance.
  let activeToken = token

  /**
   * The whole envelope, `meta` included.
   *
   * `request` below unwraps to `payload.data`, which is right for the hundred
   * call sites that want one record or one array — and silently wrong for a
   * paged list, whose `meta` carries the cursors and the total. A caller that
   * asked for `{data, meta}` got the array and read `undefined` off it, so a
   * list would render permanently empty with no next page reachable.
   */
  const requestEnvelope = async <TData>(
    path: string,
    init?: RequestInit,
    schema?: ApiResponseDataSchema<TData>,
    retried = false,
  ): Promise<ApiResponse<TData>> => {
    init?.signal?.throwIfAborted()
    const renewal = retried ? null : renewBeforeRequest?.(activeToken) ?? null
    if (renewal) {
      const renewedToken = await renewal
      if (renewedToken) activeToken = renewedToken
    }
    // Other requests on this client may renew activeToken while this one is in flight.
    // Admission must judge only the bearer actually sent by this request.
    init?.signal?.throwIfAborted()
    const requestToken = activeToken
    const headers = new Headers(init?.headers)
    if (!headers.has('content-type') && init?.body) {
      headers.set('content-type', 'application/json')
    }
    if (requestToken) {
      headers.set('authorization', `Bearer ${requestToken}`)
    }

    const response = await fetch(`${resolvedBaseUrl}${path}`, {
      ...init,
      headers,
      // Send the httpOnly refresh cookie so cross-subdomain auth flows (and
      // context switches that rotate it) work; CORS already allows credentials.
      credentials: 'include',
    })

    if (response.status === 401 && onUnauthorized && !retried) {
      const renewedToken = await onUnauthorized()
      if (renewedToken) {
        activeToken = renewedToken
        return requestEnvelope<TData>(path, init, schema, true)
      }
    }

    if (!response.ok) {
      const error = await toApiError(response)
      if (admission && isAdmissionRefusal(response.status, error.code)) {
        // A retried request is still reported: its refusal of the renewed
        // bearer is what tells the host that the renewal did not help.
        const renewedToken = await admission.refused({ code: error.code, token: requestToken })
        if (renewedToken && !retried) {
          activeToken = renewedToken
          return requestEnvelope<TData>(path, init, schema, true)
        }
      }
      throw error
    }

    admission?.admitted(requestToken)

    if (response.status === 204) {
      return { data: undefined as TData }
    }

    return parseResponseEnvelope(await response.json(), response, schema)
  }

  const request = async <TData>(
    path: string,
    init?: RequestInit,
    schema?: ApiResponseDataSchema<TData>,
  ): Promise<TData> => (await requestEnvelope<TData>(path, init, schema)).data

  return {
    getPage: (path, schema) => requestEnvelope(path, { method: 'GET' }, schema),
    postPage: (path, body, schema) => requestEnvelope(path, {
      method: 'POST', body: body === undefined ? undefined : JSON.stringify(body),
    }, schema),
    delete: (path, body, options) =>
      request(path, {
        method: 'DELETE',
        body: body === undefined ? undefined : JSON.stringify(body),
        ...(options?.signal ? { signal: options.signal } : {}),
      }),
    get: (path, schema, headers) => request(path, { method: 'GET', ...(headers ? { headers } : {}) }, schema),
    patch: (path, body, headers, schema) =>
      request(path, {
        method: 'PATCH',
        body: body === undefined ? undefined : JSON.stringify(body),
        ...(headers ? { headers } : {}),
      }, schema),
    post: (path, body, headers, schema, options) =>
      request(path, {
        method: 'POST',
        body: body === undefined ? undefined : JSON.stringify(body),
        ...(headers ? { headers } : {}),
        ...(options?.signal ? { signal: options.signal } : {}),
      }, schema),
    put: (path, body, headers, schema) =>
      request(path, {
        method: 'PUT',
        body: body === undefined ? undefined : JSON.stringify(body),
        ...(headers ? { headers } : {}),
      }, schema),
  }
}

// Re-export API data-shape types from their dedicated module so existing
// `import { ... } from '@nessie/client-core'` call sites keep working.
export type {
  AgentRecord,
  AgentTriggerActivityRecord,
  AgentTriggerDeliveryRecord,
  AgentTriggerRecord,
  AuthProviderDescriptor,
  BootstrapModeResponse,
  CallParticipantRecord,
  CallRecord,
  ChannelRecord,
  FavoriteRecord,
  FavoriteTargetType,
  MessageReaction,
  MessageSearchResult,
  PersonalAssistantBootstrapResponse,
  PersonalAssistantConfigSummary,
  PersonalAssistantInstanceRecord,
  PersonalAssistantStateResponse,
  ProjectMemberRecord,
  ProjectRecord,
  SessionState,
  TeamRecord,
  ThreadMessageRecord,
  ThreadRecord,
  ToolDescriptor,
  UnreadDirectMessagePreview,
  UnreadDirectMessageRecord,
  UnreadDirectMessagesResponse,
  UserActiveStatus,
  UserRecord,
  UserStatusRecord,
  UserStatusRuleRecord,
  UserStatusRuleScope,
  UserStatusScheduleKind,
  UserStatusScheduleRecord,
  WorkflowInstallationRecord,
  WorkflowRunDetail,
  WorkflowRunRecord,
  WorkflowRunStatus,
  WorkflowStepRunRecord,
  WorkflowStepRunStatus,
  WorkflowTemplateRecord,
} from './api-types.js'

// Re-export schema-sourced types previously surfaced from this module.
export type {
  AgentActivityResponse,
  AgentChild,
  AgentMessage,
  AgentStatusResponse,
  BuildMeProjectHandoffIntent,
  BuildMeProjectHandoffRequest,
  DeepTestReviewDepth,
  DeepTestReviewHandoffRequest,
  DeepWaterResearchDepth,
  DeepWaterResearchLaunchRequest,
  DeepWaterResearchRunRecord,
  IntegratedProductAuthMode,
  IntegratedProductCategory,
  IntegratedProductHealthStatus,
  IntegratedProductInstallState,
  IntegratedProductResponse,
  IntegrationPluginAvailability,
  IntegrationPluginInstallMode,
  IntegrationPluginManifest,
  IntegrationPluginPrivacyTier,
  IntegrationPluginSurfaceStatus,
  IntegrationUiCard,
  IntegrationUiCardAction,
  IntegrationUiCardField,
  IntegrationUiCardStatus,
  MeResponse,
  ProductAccountLinkRecord,
  ProductAccountLinkStatus,
  ProductIntegrationRunStatus,
  ProductMcpInstallationRecord,
  ProductTeamEnablementAuthority,
  ProductTeamEnablementRecord,
  SetProductTeamEnablementRequest,
  ToolCallEntry,
} from '@nessie/schemas'
