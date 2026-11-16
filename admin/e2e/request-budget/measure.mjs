// Browser requests are counted at start, including failures and cancellations.
// Query ordering is immaterial; values remain significant (paging is not a repeat).
export const requestKey = (method, url) => {
  const parsed = new URL(url)
  parsed.searchParams.sort()
  return `${method} ${parsed.pathname}${parsed.search}`
}

export const classify = (request) => {
  const path = new URL(request.url()).pathname
  if (request.resourceType() === 'image') return 'image'
  if (request.resourceType() === 'eventsource' || path === '/api/events/stream') return 'stream'
  return path.startsWith('/api/') ? 'api' : 'static'
}

export const observe = (page) => {
  const records = []
  const byRequest = new Map()
  const started = (request) => {
    const record = { kind: classify(request), key: requestKey(request.method(), request.url()),
      startMs: performance.now(), status: null, durationMs: null, serverTiming: null }
    records.push(record)
    byRequest.set(request, record)
  }
  const response = async (reply) => {
    const record = byRequest.get(reply.request())
    if (!record) return
    record.status = reply.status()
    record.serverTiming = (await reply.allHeaders())['server-timing'] ?? null
  }
  const finished = (request) => {
    const record = byRequest.get(request)
    if (record) {
      record.durationMs = performance.now() - record.startMs
      record.failure = request.failure()?.errorText ?? null
    }
  }
  page.on('request', started)
  page.on('response', response)
  page.on('requestfinished', finished)
  page.on('requestfailed', finished)
  return { records, close: () => {
    page.off('request', started)
    page.off('response', response)
    page.off('requestfinished', finished)
    page.off('requestfailed', finished)
  } }
}

export const summarize = (id, records, budget) => {
  const api = records.filter(row => row.kind === 'api')
  const counts = new Map()
  for (const row of api) counts.set(row.key, (counts.get(row.key) ?? 0) + 1)
  const repeats = [...counts].filter(([, count]) => count > 1)
  const errors = api.filter(row => row.failure || row.status === null || row.status >= 400)
  const missingTiming = api.filter(row => !row.serverTiming)
  return { id, requests: api.length, budget: budget.maxRequests, repeats,
    images: records.filter(row => row.kind === 'image').length,
    streams: records.filter(row => row.kind === 'stream').length,
    uoa: 'NOT MEASURED (no IdP)', errors: errors.map(row => row.key),
    missingTiming: missingTiming.map(row => row.key),
    passed: api.length <= budget.maxRequests && (budget.allowRepeats || !repeats.length)
      && !errors.length && !missingTiming.length }
}

// Wait for a quiet API window, not networkidle (the real event stream stays open).
export const settle = async (records, timeoutMs = 15000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const api = records.filter(row => row.kind === 'api')
    if (api.every(row => row.durationMs !== null) &&
      (!api.length || performance.now() - api.at(-1).startMs >= 1000)) return
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('API did not settle within 15 seconds')
}
