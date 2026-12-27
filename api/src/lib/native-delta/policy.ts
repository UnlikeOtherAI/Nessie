/**
 * Eligibility rules for the native-only HTTP delta transport (`X-Nessie-Native-Delta: 1`).
 *
 * Excludes admin/operator routes, privacy-sensitive Finance routes (30s live lease),
 * authentication/refresh routes, third-party Connected Mail bodies (`content-and-drafts.md`),
 * agent email approvals/mailboxes, Alerts (live UOA invitation labels), shared boards,
 * secret/capability-token routes, Dev secret-bearing/cursor routes, and live streams.
 *
 * Kept strictly synchronized with iOS (`NativeDeltaCodec.swift`) and Android
 * (`NativeDeltaCodec.kt`).
 */

export const NATIVE_DELTA_HEADER = 'x-nessie-native-delta'
export const NATIVE_DELTA_BASE_HEADER = 'x-nessie-delta-base'
export const NATIVE_DELTA_MODE_HEADER = 'x-nessie-delta-mode'
export const NATIVE_DELTA_BASE_HASH_HEADER = 'x-nessie-delta-base-hash'
export const NATIVE_DELTA_HASH_HEADER = 'x-nessie-delta-hash'
export const NATIVE_DELTA_VERSION_HEADER = 'x-nessie-delta-version'
export const NATIVE_DELTA_VERSION = '1'

const TABLE_QUERY_PATH = /^\/api\/v1\/tables\/[^/]+\/query$/
const KNOWLEDGE_SEARCH_PATH = /^\/api\/v1\/knowledge\/search$/

const EXCLUDED_PREFIXES = [
  // Admin, operator, telemetry, billing, audit, safeguarding, supervision
  '/api/admin',
  '/api/v1/admin',
  '/api/v1/billing',
  '/api/v1/billing-platform',
  '/api/v1/ops',
  '/api/v1/platform',
  '/api/v1/audit-log',
  '/api/v1/ledger',
  '/api/v1/usage',
  '/api/v1/safeguarding',
  '/api/v1/supervision',
  '/api/v1/workflows/audit-log',
  '/api/v1/workflows/secrets',
  '/api/v1/workflows/approvals',
  '/api/v1/identity/safeguarding',
  '/api/v1/identity/supervision',
  '/api/v1/integrations/admin',
  // Finance (strict 30s hard lease, privacySensitive, never persisted)
  '/api/v1/finance',
  // Auth lifecycle & health
  '/api/auth',
  '/api/health',
  // Binary attachments
  '/api/attachments',
  // Connected Mail, agent email drafts/previews, third-party OAuth, WhatsApp/Meta connect, imports
  '/api/v1/comms/mail',
  '/api/v1/comms/gmail',
  '/api/v1/comms/google',
  '/api/v1/gmail',
  '/api/v1/comms/agent-email',
  '/api/v1/comms/mailbox',
  '/api/v1/comms/mailbox-connections',
  '/api/v1/comms/mailbox-shares',
  '/api/v1/comms/connections',
  '/api/v1/comms/whatsapp',
  '/api/v1/comms/meta/connect',
  '/api/v1/comms/meta/status',
  '/api/v1/comms/providers',
  '/api/v1/comms/import-sources',
  '/api/v1/comms/customer-imports',
  '/api/v1/comms/sms-administration',
  // Shared boards carry private, no-store cross-team revocation semantics
  '/api/v1/tasks/shared-boards',
  '/api/v1/tasks/shared',
  // Security / DeepTest pentest & KYC routes
  '/api/v1/integrations/deeptest',
  // Signed MCP proof tokens & pairing
  '/api/v1/integrations/mcp/agent-access',
  '/api/v1/mcp/agent-access',
  '/api/executor-pairing',
  '/api/v1/executors/executor-access-changes',
  '/api/v1/executors/executor-sessions',
  '/api/v1/executors/retained-t3-import',
  '/api/v1/executors/t3/environments',
  '/api/v1/executors/t3/execution',
  '/api/v1/executors/dev/machines/t3-sessions',
  '/api/v1/executors/dev/machines/t3-connect',
  '/api/v1/t3/environments',
  // Dev builds carry stop.proof secrets
  '/api/v1/executors/dev/builds',
  '/api/v1/dev/builds',
] as const

const EXCLUDED_PATTERNS = [
  // User alerts list projects live UOA invitation labels (no-store contract; /alerts/summary stays eligible)
  /^\/api\/v1\/messaging\/alerts$/,
  // Capability tokens & live join URIs
  /^\/api\/v1\/knowledge\/pages\/[^/]+\/public-link$/,
  /^\/api\/v1\/messaging\/channels\/[^/]+\/call$/,
  // Keep high-cardinality searches out of the cache, including requests from
  // old clients that used the retired global messages route and its subpaths.
  /^\/api\/v1\/messaging\/(?:messages\/)?search(?:\/|$)/,
  /^\/api\/v1\/messaging\/channels\/[^/]+\/messages\/search$/,
  // Admin-only supervised member & channel views
  /^\/api\/v1\/identity\/people\/[^/]+\/supervision(?:\/|$)/,
  /^\/api\/v1\/identity\/channels\/[^/]+\/supervision(?:\/|$)/,
  // Mailbox sync & automation controls
  /^\/api\/v1\/identity\/accounts\/[^/]+\/mail-(?:sync|automation)(?:\/|$)/,
  // Agent mailbox bodies (htmlBody/textBody)
  /^\/api\/v1\/comms\/agents\/[^/]+\/mailbox(?:\/|$)/,
  // Actor-bound CRM relation recovery continuations
  /^\/api\/v1\/comms\/crm\/.*\/relations\/pending(?:\/|$)/,
  // Connector credentials
  /^\/api\/v1\/integrations\/mcp\/instances\/[^/]+\/credentials(?:\/|$)/,
  // Private remote browser screenshots
  /^\/api\/v1\/executors\/browser-sessions\/[^/]+\/screenshot$/,
  // Dev endpoints carrying ownerKey, viewer PII, live screen ANSI, secret prompts, or live logs
  /^\/api\/v1\/executors\/[^/]+\/coding-sessions(?:\/|$)/,
  /^\/api\/v1\/executors\/[^/]+\/t3-sessions(?:\/|$)/,
  /^\/api\/v1\/executors\/[^/]+\/access$/,
  /^\/api\/v1\/executors\/[^/]+\/pairing-pending$/,
  /^\/api\/v1\/executors\/[^/]+\/monitor(?:\/|$)/,
  // One ticket's work lists its builds with their stop.proof secrets; its log is live
  /^\/api\/v1\/executors\/dev\/work\/[^/]+(?:\/|$)/,
  // Ephemeral approval drafts & trigger delivery evidence
  /^\/api\/v1\/comms\/conversations\/[^/]+\/draft-approval$/,
  /^\/api\/v1\/comms\/approvals\/[^/]+\/draft$/,
  /^\/api\/v1\/workflows\/triggers\/[^/]+\/history\/[^/]+\/evidence$/,
  // Binary attachment sub-paths (JSON attachment list routes stay eligible)
  /\/attachments\/[^/]+(?:\/(?:download|content|raw|preview|thumbnail))?$/,
  /\/thumbnail$/,
  /\/export$/,
] as const

const matchesPrefix = (cleanPath: string, prefix: string): boolean =>
  cleanPath === prefix || cleanPath.startsWith(`${prefix}/`)

const splitUrl = (rawUrl: string): [string, string] => {
  const q = rawUrl.indexOf('?')
  return q < 0 ? [rawUrl, ''] : [rawUrl.slice(0, q), rawUrl.slice(q + 1)]
}

const decodePathForPolicy = (rawPath: string): string | null => {
  if (!rawPath.includes('%')) return rawPath
  try {
    return decodeURIComponent(rawPath)
  } catch {
    return null
  }
}

export const isTableQueryRoute = (method: string, cleanPath: string): boolean =>
  method === 'POST' && TABLE_QUERY_PATH.test(cleanPath)

export const isCacheablePostRoute = (method: string, cleanPath: string): boolean =>
  method === 'POST' && (TABLE_QUERY_PATH.test(cleanPath) || KNOWLEDGE_SEARCH_PATH.test(cleanPath))

export const isNativeDeltaEligible = (method: string, rawUrl: string): boolean => {
  const upperMethod = method.toUpperCase()
  const [rawPath, queryString] = splitUrl(rawUrl)
  const cleanPath = decodePathForPolicy(rawPath)
  if (!cleanPath || !cleanPath.startsWith('/api/')) return false
  // Refuse percent-encoded path traversal/obfuscation (e.g. /api/v1/%2f...).
  if (rawPath !== cleanPath && /%(?:2f|5c|2e)/i.test(rawPath)) return false

  const isGet = upperMethod === 'GET'
  if (!isGet && !isCacheablePostRoute(upperMethod, cleanPath)) return false

  for (const prefix of EXCLUDED_PREFIXES) {
    if (matchesPrefix(cleanPath, prefix)) return false
  }
  for (const pattern of EXCLUDED_PATTERNS) {
    if (pattern.test(cleanPath)) return false
  }

  // Exclude realtime streams, websockets, and binary downloads.
  if (
    cleanPath.endsWith('/stream')
    || cleanPath.endsWith('/events')
    || cleanPath.endsWith('/live')
    || cleanPath.endsWith('/live-draft')
    || cleanPath === '/api/v1/messaging/activity'
    || cleanPath.endsWith('/avatar')
    || cleanPath.endsWith('/download')
  ) {
    return false
  }

  // Exclude already-incremental delta queries.
  if (queryString) {
    const params = new URLSearchParams(queryString)
    if (params.has('updatedSince') || params.has('afterSeq')) return false
  }

  return true
}

export const normalizeRequestUrl = (rawUrl: string): string => {
  const [cleanPath, queryString] = splitUrl(rawUrl)
  if (!queryString) return cleanPath
  const params = new URLSearchParams(queryString)
  const entries = [...params.entries()].sort(([ak, av], [bk, bv]) =>
    ak === bk ? av.localeCompare(bv) : ak.localeCompare(bk))
  if (entries.length === 0) return cleanPath
  const sorted = new URLSearchParams()
  for (const [key, value] of entries) sorted.append(key, value)
  return `${cleanPath}?${sorted.toString()}`
}
