import { safeFetch, type PinnedFetch } from './url-safety.js'
import type { DeepTestHumanCall, DeepTestIdentityService } from './deeptest-identity.js'

const DEFAULT_TIMEOUT_MS = 25_000

export class DeepTestApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly upstreamCode: string,
    message: string,
  ) {
    super(message)
    this.name = 'DeepTestApiError'
  }
}

export type DeepTestReviewTrack = 'security' | 'decepticon' | 'architecture'

export type DeepTestInvestigation = {
  id: string
  name?: string
  status: string
  status_reason?: string | null
  source?: {
    kind?: string
    display_name?: string
    ref?: string | null
    revision?: string | null
    metadata?: { ref?: string | null } | null
  } | null
  pack?: { name?: string; version?: string; digest?: string; title?: string } | null
  created_at?: string
  started_at?: string | null
  finished_at?: string | null
  completed_at?: string | null
  coverage?: DeepTestCoverageSummary | null
  progress?: DeepTestProgressSummary | null
}

export type DeepTestReportRow = {
  id: string
  investigation_id: string
  job_id?: string | null
  track?: DeepTestReviewTrack | null
  investigation_name?: string | null
  format: string
  status: 'requested' | 'rendering' | 'ready' | 'failed'
  content_type: string | null
  size_bytes: number | null
  digest: string | null
  error: string | null
  created_at: string
  completed_at: string | null
}

export type DeepTestJobTrack = {
  track: DeepTestReviewTrack
  investigation_id: string
  pack: { name: string; version: string; title: string }
  status: string
  status_reason: string | null
  started_at: string | null
  finished_at: string | null
  completion: number
  obligations: {
    total: number
    done: number
    by_status: Record<string, number>
  }
  findings: {
    total: number
    by_severity: Record<string, number>
    by_status: Record<string, number>
  }
  work_items: {
    total: number
    by_status: Record<string, number>
  }
  workers: {
    active: number
    gone: number
  }
  decepticon?: {
    status: string | null
    detail: Record<string, unknown> | null
  } | null
  reports: DeepTestReportRow[]
}

export type DeepTestJob = {
  id: string
  name: string
  status: string
  status_reason: string | null
  source: {
    kind: string
    display_name: string
    ref: string | null
    revision: string | null
  }
  scope?: {
    include?: string[]
    exclude?: string[]
    context?: string[]
    changed_since?: string
    changed_paths?: string[]
  }
  partial?: {
    kind: 'full' | 'partial'
    changed_since?: string | null
    base_revision?: string | null
    changed_artifacts?: number
    unchanged_skipped?: number
    resolution?: string
  }
  selected_tracks: DeepTestReviewTrack[]
  tracks: DeepTestJobTrack[]
  findings_total: number
  findings_by_severity: Record<string, number>
  reports_ready: number
  created_at: string
  started_at: string | null
  finished_at: string | null
}

export type DeepTestCoverageSummary = {
  artifacts?: {
    discovered?: number
    total?: number
    in_scope?: number
    context?: number
    excluded?: number
    accounted?: number
    unclaimed?: number
  }
  obligations?: {
    total?: number
    terminal?: number
    by_status?: Record<string, number>
    reused?: number
    completion?: number
  }
  requirements?: Array<{
    key: string
    title?: string
    total?: number
    by_status?: Record<string, number>
  }>
  by_requirement?: Array<{
    key: string
    title?: string
    total?: number
    by_status?: Record<string, number>
  }>
  limitations?: string[]
  gaps?: Array<{ reason?: string; message?: string }>
}

export type DeepTestProgressSummary = {
  obligations?: { total?: number; terminal?: number; by_status?: Record<string, number> }
  work_items?: { total?: number; by_status?: Record<string, number>; by_kind?: Record<string, number> }
  executions?: { total?: number; running?: number; by_status?: Record<string, number> }
  findings?: { total?: number; by_status?: Record<string, number>; by_severity?: Record<string, number> }
}

export type DeepTestFindingRow = {
  id: string
  investigation_id: string
  job_id?: string | null
  track?: DeepTestReviewTrack | null
  title: string
  statement?: string | null
  severity?: string | null
  classification?: string | null
  status?: string | null
  category?: string | null
  impact?: string | null
  recommendation?: string | null
  requirement_key?: string | null
  /** Only on a finding read by itself. */
  requirement?: { key?: string; title?: string | null } | null
  created_at?: string
  /** The same problem keeps its fingerprint within a review, and its lineage from one review to the next. */
  fingerprint?: string | null
  provenance?: { lineage?: string | null } | null
  subjects?: Array<{ id?: string; kind?: string; key?: string }>
  evidence?: Array<{
    id?: string
    role?: string
    verification?: string
    artifact_path?: string | null
    path?: string | null
    locator?: {
      path?: string
      start_line?: number
      end_line?: number
      lines?: [number, number]
    } | null
    excerpt?: string | null
    content?: string | null
    summary?: string | null
  }>
  /** `verdict` only when a second reviewer ruled; a finding settled by policy has none. */
  review?: { rationale?: string | null; verdict?: 'downgrade' | 'reject' | 'uphold' | null } | null
  /** Every version of the finding, oldest first; `reason` is `review:<verdict>` on the one a review left. */
  revisions?: Array<{ reason?: string | null; snapshot?: { severity?: string | null } | null; version: number }>
  metadata?: Record<string, unknown> | null
}

export type DeepTestRequirementRow = {
  id: string
  key: string
  title?: string | null
  description?: string | null
  obligations?: { total: number; by_status: Record<string, number> }
}

/** A place this DeepTest deployment runs reviews, under its own name for it. */
export type DeepTestInferenceOption = { id: string; available: boolean; external: boolean; default: boolean }

export type DeepTestReportContentResult = {
  contentType: string
  contentDisposition: string | null
  body: Buffer
}

export type DeepTestClientCallContext = Omit<DeepTestHumanCall, 'audience'>

export type DeepTestClient = {
  storeSourceCredential: (ctx: DeepTestClientCallContext, token: string) => Promise<{ credential_ref: string }>
  createInvestigation: (
    ctx: DeepTestClientCallContext,
    body: {
      pack: { kind: 'installed'; name: string } | { kind: 'topic'; requirement: string }
      source: { kind: 'git'; url: string; ref?: string; credential_ref?: string }
      mode?: 'complete' | 'bounded'
      /** DeepTest2 requires a name; the inference profile is left to its deployment default. */
      name: string
    },
  ) => Promise<DeepTestInvestigation>
  startInvestigation: (ctx: DeepTestClientCallContext, investigationId: string) => Promise<DeepTestInvestigation>
  listInvestigations?: (ctx: DeepTestClientCallContext) => Promise<DeepTestInvestigation[]>
  getInvestigation: (ctx: DeepTestClientCallContext, investigationId: string) => Promise<DeepTestInvestigation>
  listFindings: (ctx: DeepTestClientCallContext, investigationId: string) => Promise<DeepTestFindingRow[]>
  getFinding: (ctx: DeepTestClientCallContext, findingId: string) => Promise<DeepTestFindingRow>
  getCoverage: (ctx: DeepTestClientCallContext, investigationId: string) => Promise<DeepTestCoverageSummary>
  listRequirements: (ctx: DeepTestClientCallContext, investigationId: string) => Promise<DeepTestRequirementRow[]>
  listPacks: (ctx: DeepTestClientCallContext) => Promise<Array<{ name: string; version: string; digest: string }>>
  listInferenceOptions?: (ctx: DeepTestClientCallContext) => Promise<DeepTestInferenceOption[]>
  // Multi-track review jobs, DB reports, and WebSocket upgrade helpers
  createJob?: (
    ctx: DeepTestClientCallContext,
    body: {
      name: string
      source: { kind: 'git'; url: string; ref?: string; credential_ref?: string }
      tracks: DeepTestReviewTrack[]
      /** The deployment's name for where the review runs, from `listInferenceOptions`. */
      inference_option?: string
      scope?: { changed_since?: string }
      decepticon?: {
        target?: string
        workspace?: string
        instruction?: string
        approve_roe?: string
      }
      autostart?: boolean
    },
  ) => Promise<DeepTestJob>
  getJob?: (ctx: DeepTestClientCallContext, jobId: string) => Promise<DeepTestJob>
  listJobFindings?: (
    ctx: DeepTestClientCallContext,
    jobId: string,
    opts?: { track?: DeepTestReviewTrack },
  ) => Promise<DeepTestFindingRow[]>
  listJobReports?: (
    ctx: DeepTestClientCallContext,
    jobId: string,
    opts?: { track?: DeepTestReviewTrack },
  ) => Promise<DeepTestReportRow[]>
  requestJobReports?: (
    ctx: DeepTestClientCallContext,
    jobId: string,
    body: { format: 'html' | 'json' | 'markdown' | 'pdf'; track?: DeepTestReviewTrack },
  ) => Promise<{ reports: DeepTestReportRow[] }>
  controlJob?: (
    ctx: DeepTestClientCallContext,
    jobId: string,
    action: 'pause' | 'resume' | 'cancel' | 'retry-blocked',
    body?: { track?: DeepTestReviewTrack; reason?: string },
  ) => Promise<DeepTestJob>
  listInvestigationReports?: (
    ctx: DeepTestClientCallContext,
    investigationId: string,
  ) => Promise<DeepTestReportRow[]>
  requestInvestigationReport?: (
    ctx: DeepTestClientCallContext,
    investigationId: string,
    body: { format: 'html' | 'json' | 'markdown' | 'pdf' },
  ) => Promise<DeepTestReportRow>
  getReportContent?: (
    ctx: DeepTestClientCallContext,
    reportId: string,
  ) => Promise<DeepTestReportContentResult>
  downloadReport?: (
    ctx: DeepTestClientCallContext,
    reportId: string,
  ) => Promise<DeepTestReportContentResult>
  wsUpgradeConfig?: (
    ctx: DeepTestClientCallContext,
    pathWithQuery: string,
  ) => Promise<{ url: string; headers: Record<string, string> }>
}

export const createDeepTestClient = (
  identity: DeepTestIdentityService,
  deps: { fetchImpl?: PinnedFetch } = {},
): DeepTestClient => {
  const baseUrl = identity.apiBaseUrl.replace(/\/+$/, '')

  const rawRequest = async (
    ctx: DeepTestClientCallContext,
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    options: { body?: unknown; accept?: string } = {},
  ): Promise<Response> => {
    const headers = await identity.humanRequestHeaders({ ...ctx, audience: baseUrl })
    const signal = AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
    const response = await safeFetch(
      new URL(`${baseUrl}${path}`),
      {
        method,
        headers: {
          Accept: options.accept ?? 'application/json',
          ...headers,
          ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal,
      },
      {
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
        maxRedirects: 0,
      },
    )
    if (!response.ok) {
      const text = await response.text()
      let code = 'upstream_error'
      let message = `DeepTest API returned HTTP ${response.status}`
      try {
        const parsed = JSON.parse(text) as { error?: { code?: string; message?: string } }
        if (parsed?.error?.code) code = parsed.error.code
        if (parsed?.error?.message) message = parsed.error.message
      } catch {
        // Keep generic message when body is non-JSON.
      }
      throw new DeepTestApiError(response.status, code, message)
    }
    return response
  }

  const request = async <T>(
    ctx: DeepTestClientCallContext,
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T> => {
    const response = await rawRequest(ctx, method, path, { body })
    const text = await response.text()
    if (!text.trim()) return undefined as T
    return JSON.parse(text) as T
  }

  /**
   * Every row of a paged list. A review of a large repository holds more findings than one page,
   * and a reader that stopped there would show and import only the worst of them.
   */
  const everyPage = async <T>(
    ctx: DeepTestClientCallContext,
    path: string,
    query: Record<string, string>,
  ): Promise<T[]> => {
    const items: T[] = []
    const seen = new Set<string>()
    let cursor: string | null = null
    do {
      const qs: URLSearchParams = new URLSearchParams({ ...query, ...(cursor ? { cursor } : {}) })
      const page: { items?: T[]; next_cursor?: string | null } | undefined =
        await request(ctx, 'GET', `${path}?${qs.toString()}`)
      if (Array.isArray(page?.items)) items.push(...page.items)
      cursor = page?.next_cursor ?? null
      if (cursor && seen.has(cursor)) throw new DeepTestApiError(502, 'invalid_cursor', 'DeepTest repeated a page.')
      if (cursor) seen.add(cursor)
    } while (cursor)
    return items
  }

  return {
    storeSourceCredential: (ctx, token) =>
      request(ctx, 'POST', '/v1/source-credentials', { token }),
    createInvestigation: (ctx, body) =>
      request(ctx, 'POST', '/v1/investigations', body),
    startInvestigation: (ctx, investigationId) =>
      request(ctx, 'POST', `/v1/investigations/${encodeURIComponent(investigationId)}/start`, {}),
    listInvestigations: (ctx) => everyPage(ctx, '/v1/investigations', { limit: '500' }),
    getInvestigation: (ctx, investigationId) =>
      request(ctx, 'GET', `/v1/investigations/${encodeURIComponent(investigationId)}`),
    listFindings: (ctx, investigationId) =>
      everyPage(ctx, `/v1/investigations/${encodeURIComponent(investigationId)}/findings`, { limit: '500' }),
    getFinding: (ctx, findingId) =>
      request(ctx, 'GET', `/v1/findings/${encodeURIComponent(findingId)}`),
    getCoverage: (ctx, investigationId) =>
      request(ctx, 'GET', `/v1/investigations/${encodeURIComponent(investigationId)}/coverage`),
    listRequirements: async (ctx, investigationId) => {
      // DeepTest2 returns a raw array for `/requirements`; tolerate a paged envelope too.
      const raw = await request<DeepTestRequirementRow[] | { items?: DeepTestRequirementRow[] }>(
        ctx,
        'GET',
        `/v1/investigations/${encodeURIComponent(investigationId)}/requirements?limit=500`,
      )
      return Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : []
    },
    listPacks: (ctx) => request(ctx, 'GET', '/v1/packs'),
    listInferenceOptions: async (ctx) =>
      (await request<{ items: DeepTestInferenceOption[] }>(ctx, 'GET', '/v1/inference-options')).items,

    createJob: (ctx, body) => request(ctx, 'POST', '/v1/jobs', body),
    getJob: (ctx, jobId) => request(ctx, 'GET', `/v1/jobs/${encodeURIComponent(jobId)}`),
    listJobFindings: (ctx, jobId, opts) =>
      everyPage(ctx, `/v1/jobs/${encodeURIComponent(jobId)}/findings`, {
        limit: '500', ...(opts?.track ? { track: opts.track } : {}),
      }),
    listJobReports: async (ctx, jobId, opts) => {
      const qs = new URLSearchParams({ limit: '200', ...(opts?.track ? { track: opts.track } : {}) })
      const page = await request<{ items: DeepTestReportRow[] }>(
        ctx,
        'GET',
        `/v1/jobs/${encodeURIComponent(jobId)}/reports?${qs.toString()}`,
      )
      return Array.isArray(page?.items) ? page.items : []
    },
    requestJobReports: (ctx, jobId, body) =>
      request(ctx, 'POST', `/v1/jobs/${encodeURIComponent(jobId)}/reports`, body),
    controlJob: (ctx, jobId, action, body) =>
      request(ctx, 'POST', `/v1/jobs/${encodeURIComponent(jobId)}/${action}`, body ?? {}),
    listInvestigationReports: (ctx, investigationId) =>
      request(ctx, 'GET', `/v1/investigations/${encodeURIComponent(investigationId)}/reports`),
    requestInvestigationReport: (ctx, investigationId, body) =>
      request(ctx, 'POST', `/v1/investigations/${encodeURIComponent(investigationId)}/reports`, body),
    getReportContent: async (ctx, reportId) => {
      const res = await rawRequest(ctx, 'GET', `/v1/reports/${encodeURIComponent(reportId)}/content`, {
        accept: '*/*',
      })
      return {
        contentType: res.headers.get('content-type') ?? 'text/plain; charset=utf-8',
        contentDisposition: res.headers.get('content-disposition'),
        body: Buffer.from(await res.arrayBuffer()),
      }
    },
    downloadReport: async (ctx, reportId) => {
      const res = await rawRequest(ctx, 'GET', `/v1/reports/${encodeURIComponent(reportId)}/download`, {
        accept: '*/*',
      })
      return {
        contentType: res.headers.get('content-type') ?? 'application/octet-stream',
        contentDisposition: res.headers.get('content-disposition'),
        body: Buffer.from(await res.arrayBuffer()),
      }
    },
    wsUpgradeConfig: async (ctx, pathWithQuery) => {
      const headers = await identity.humanRequestHeaders({ ...ctx, audience: baseUrl })
      const wsBase = baseUrl.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://')
      return { url: `${wsBase}${pathWithQuery}`, headers }
    },
  }
}
