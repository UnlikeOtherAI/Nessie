const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i
const actions = new Set(['page_inspect', 'page_click', 'page_fill', 'page_select', 'page_scroll', 'help_show', 'page_back'])
const authPosts = new Set(['/api/auth/refresh', '/api/auth/debug-login/redeem', '/api/auth/debug-login/issue'])
const backgroundPosts = new Map([
  ['/api/presence/heartbeat', 'presence_heartbeat'],
  ['/api/push-surfaces/heartbeat', 'push_surface_heartbeat'],
])
const refusalReasons = new Set(['invalid_input', 'oversized', 'review_unavailable', 'review_malformed',
  'unsafe', 'anonymization_unavailable', 'anonymization_failed', 'privacy_not_cleared', 'invalid_route', 'procedure_conflict'])

/** Exact background owners only; no preference, acknowledgement or business writes. */
export const classifyLiveRequest = (method, pathname, installationPublicId) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return 'read'
  if (method !== 'POST') return 'blocked_write'
  if (authPosts.has(pathname)) return 'auth_session'
  const background = backgroundPosts.get(pathname)
  if (background) return background
  if (uuid.test(installationPublicId) && ['page', 'chat', 'procedures'].some((operation) =>
    pathname === `/api/site-agent/embed/${installationPublicId}/${operation}`)) return 'site_agent'
  return 'blocked_write'
}

/** Reads only closed site-agent DTOs; no auth response body ever enters Node. */
export const liveResponseReceipt = async (response) => {
  const pathname = new URL(response.url()).pathname
  let operation
  if (pathname === '/api/auth/debug-login/redeem') operation = 'login_code_redemption'
  else if (pathname.startsWith('/api/auth/')) return null
  else if (pathname === '/api/site-agent/pilot') operation = 'pilot'
  else if (pathname === '/api/billing/capability') operation = 'billing_capability'
  else if (pathname === '/api/billing/credits') operation = 'billing_credits'
  else operation = /^\/api\/site-agent\/embed\/[\da-f-]{36}\/(chat|page|procedures|config)$/.exec(pathname)?.[1]
  if (!operation) return null
  const receipt = { at: new Date().toISOString(), operation, method: response.request().method(), status: response.status() }
  if (operation === 'login_code_redemption') return { receipt }
  // Read this one safe response header, never an auth response's complete Set-Cookie map.
  const requestId = await response.headerValue('x-request-id')
  if (requestId && uuid.test(requestId)) receipt.requestId = requestId
  let pilot
  try {
    const body = await response.json()
    if (operation === 'pilot') pilot = { enabled: body.data?.enabled === true, canTeach: body.data?.canTeach === true,
      installationPublicId: uuid.test(body.data?.installationPublicId) ? body.data.installationPublicId : null }
    if (operation === 'chat' && body.data) {
      const value = body.data
      if (uuid.test(value.observationId)) receipt.observationId = value.observationId
      if (uuid.test(value.pageEpoch)) receipt.pageEpoch = value.pageEpoch
      if (typeof value.canTeach === 'boolean') receipt.canTeach = value.canTeach
      if (actions.has(value.action?.name)) receipt.action = value.action.name
    }
    if (operation === 'procedures' && ['saved', 'refused'].includes(body.data?.status)) {
      receipt.result = body.data.status
      if (refusalReasons.has(body.data.reason)) receipt.reason = body.data.reason
    }
    if (typeof body.error?.code === 'string' && /^[A-Z_]{1,80}$/.test(body.error.code)) receipt.code = body.error.code
  } catch { receipt.bodyUnavailable = true }
  return { receipt, ...(pilot ? { pilot } : {}) }
}
