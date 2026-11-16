// Browser requests are counted at start, including failures and cancellations.
// Query ordering is immaterial; values remain significant (paging is not a repeat).
export const requestKey = (method, url) => {
  const parsed = new URL(url)
  parsed.searchParams.sort()
  return `${method} ${parsed.pathname}${parsed.search}`
}

export const classify = (request, apiOrigins) => {
  const url = new URL(request.url())
  const path = url.pathname
  if (!['http:', 'https:'].includes(url.protocol)) return 'static'
  if (request.resourceType() === 'image') return 'image'
  const avatar = /^\/api\/(?:users\/[^/]+|teams\/[^/]+|team(?:\/members\/[^/]+)?)\/avatar$/.test(path)
  if (avatar && ['GET', 'HEAD'].includes(request.method())) return 'image'
  if (request.resourceType() === 'eventsource' || path === '/api/events/stream') return 'stream'
  return path.startsWith('/api/') && (!apiOrigins || apiOrigins.includes(url.origin)) ? 'api' : 'static'
}

export const observe = (page, apiOrigins) => {
  const records = []
  const byRequest = new Map()
  const started = (request) => {
    const record = { kind: classify(request, apiOrigins), key: requestKey(request.method(), request.url()),
      resourceType: request.resourceType(), startMs: performance.now(),
      startedEpochMs: Date.now(),
      status: null, durationMs: null, serverTiming: null }
    records.push(record)
    byRequest.set(request, record)
  }
  const response = async (reply) => {
    const record = byRequest.get(reply.request())
    if (!record) return
    record.status = reply.status()
    const headers = await reply.allHeaders()
    record.serverTiming = headers['server-timing'] ?? null
    if (headers['content-type']?.startsWith('image/')) {
      record.kind = 'image'
      let previous = reply.request().redirectedFrom()
      while (previous) {
        const redirect = byRequest.get(previous)
        if (redirect) redirect.kind = 'image'
        previous = previous.redirectedFrom()
      }
    }
    if (headers['content-type']?.startsWith('text/event-stream')) record.kind = 'stream'
  }
  const finished = (request) => {
    const record = byRequest.get(request)
    if (record) {
      record.finishedMs = performance.now()
      record.timing = request.timing()
      if (record.timing.startTime > 0) record.startedEpochMs = record.timing.startTime
      record.durationMs = record.timing.responseEnd >= 0
        ? record.timing.responseEnd : record.finishedMs - record.startMs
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
  const dbOperations = api.reduce((total, row) => total +
    Number(/(?:^|,\s*)db;[^,]*desc="(\d+) quer(?:y|ies)"/.exec(row.serverTiming ?? '')?.[1] ?? 0), 0)
  return { id, requests: api.length, budget: budget.maxRequests, repeats,
    dbOperations, maxRequestMs: Math.round(Math.max(0, ...api.map(row => row.durationMs ?? 0))),
    images: records.filter(row => row.kind === 'image').length,
    streams: records.filter(row => row.kind === 'stream').length,
    uoa: 'NOT MEASURED (no IdP)', errors: errors.map(row => row.key),
    missingTiming: missingTiming.map(row => row.key),
    passed: api.length <= budget.maxRequests && (budget.allowRepeats || !repeats.length)
      && !errors.length && !missingTiming.length }
}

// Wait for a quiet API window, not networkidle (the real event stream stays open).
export const settle = async (records, timeoutMs = 15000, include = () => true) => {
  const deadline = Date.now() + timeoutMs
  const startedAt = performance.now()
  while (Date.now() < deadline) {
    const work = records.filter(row => include(row) && (row.kind === 'api' || row.resourceType === 'script'))
    const latestEnd = Math.max(startedAt, ...work.map(row => row.finishedMs ?? row.startMs))
    if (work.every(row => row.durationMs !== null) && performance.now() - latestEnd >= 1000) return
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('API did not settle within 15 seconds')
}
