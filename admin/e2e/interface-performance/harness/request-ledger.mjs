// A record is created at request start, never inferred from successful replies.
// Keep credentials, request bodies and response content out of durable evidence.
const queryKeys = new Set(['limit', 'offset', 'page', 'direction', 'unread', 'listTab', 'index', 'tier'])

export const safeRequestUrl = (raw) => {
  const url = new URL(raw)
  const query = new URLSearchParams([...url.searchParams].filter(([key]) => queryKeys.has(key)))
  return `${url.pathname}${query.size ? `?${query}` : ''}`
}

export const classifyRequest = (raw, type) => {
  const path = new URL(raw).pathname
  if (type === 'websocket') return 'websocket'
  if (path.endsWith('/stream') || path === '/api/activity') return 'stream'
  if (path.startsWith('/api/')) return 'api'
  if (type === 'script' || /\.(?:m?js|tsx?)$/.test(path)) return 'script'
  if (type === 'stylesheet' || path.endsWith('.css')) return 'style'
  return 'asset'
}

export class RequestLedger {
  constructor(clock = () => performance.now()) {
    this.clock = clock
    this.startedAt = clock()
    this.records = []
    this.byRequest = new Map()
    this.pending = new Set()
    this.identities = new Map()
  }

  start(request) {
    const identity = `${request.method()} ${request.url()}`
    if (!this.identities.has(identity)) this.identities.set(identity, this.identities.size + 1)
    const record = {
      id: this.records.length + 1,
      url: safeRequestUrl(request.url()),
      method: request.method(),
      requestIdentity: this.identities.get(identity),
      queryKeys: [...new URL(request.url()).searchParams.keys()].sort(),
      type: request.resourceType(),
      category: classifyRequest(request.url(), request.resourceType()),
      startedMs: this.clock() - this.startedAt,
      state: 'pending',
      status: null,
      decodedBytes: null,
      responseBodyBytes: null,
    }
    this.records.push(record)
    this.byRequest.set(request, record)
    return record
  }

  finish(request, values = {}) {
    const record = this.byRequest.get(request)
    if (!record) return
    Object.assign(record, values, { state: 'completed', endedMs: values.endedMs ?? this.clock() - this.startedAt })
  }

  fail(request) {
    const record = this.byRequest.get(request)
    if (!record) return
    Object.assign(record, {
      state: 'failed', endedMs: this.clock() - this.startedAt,
      failure: request.failure()?.errorText ?? 'unknown',
    })
  }

  summary(untilMs = Infinity) {
    const rows = this.records.filter((record) => record.startedMs <= untilMs)
    const totals = { attempted: rows.length, completed: 0, failed: 0, pending: 0, decodedBytes: 0,
      responseBodyBytes: 0, unknownByteResponses: 0, repeatedAttempts: 0 }
    const seen = new Set()
    for (const row of rows) {
      const state = row.endedMs > untilMs ? 'pending' : row.state
      totals[state] += 1
      totals.decodedBytes += state === 'completed' ? row.decodedBytes ?? 0 : 0
      totals.responseBodyBytes += state === 'completed' ? row.responseBodyBytes ?? 0 : 0
      if (state === 'completed' && row.decodedBytes === null) totals.unknownByteResponses += 1
      const identity = row.requestIdentity
      if (seen.has(identity)) totals.repeatedAttempts += 1
      seen.add(identity)
    }
    return totals
  }

  attach(page) {
    const started = (request) => this.start(request)
    const failed = (request) => this.fail(request)
    const finished = (request) => {
      const endedMs = this.clock() - this.startedAt
      const work = (async () => {
        const response = await request.response()
        const sizes = await request.sizes().catch(() => null)
        const body = await response?.body().catch(() => null)
        this.finish(request, { endedMs, status: response?.status() ?? null,
          decodedBytes: body?.byteLength ?? null,
          // Chromium can report a negative transport size for a fulfilled mock.
          responseBodyBytes: sizes?.responseBodySize >= 0 ? sizes.responseBodySize : null })
      })().finally(() => this.pending.delete(work))
      this.pending.add(work)
    }
    page.on('request', started)
    page.on('requestfailed', failed)
    page.on('requestfinished', finished)
    return async () => {
      page.off('request', started)
      page.off('requestfailed', failed)
      page.off('requestfinished', finished)
      await Promise.allSettled([...this.pending])
    }
  }
}
