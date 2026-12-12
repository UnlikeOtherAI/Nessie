import type { FastifyReply, FastifyRequest } from 'fastify'
import type { NessieConfig } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { apiResourceTemplate } from '../lib/api-resource.js'
import { sendApiError } from '../lib/api.js'
import type { RateLimiter, RateLimitRule } from '../services/rate-limit.js'

/**
 * Store-key buckets for the rate limiter (issue #211). The bucket lives in the
 * store key (`sha256(bucket:identity)`), the audit resourceId, and the
 * ops-health breakdown — never in the rule, which is only `{max, windowMs}`
 * thresholds loaded from config.
 *
 * Every name here MUST also exist under `config.api.rateLimit`: `rateLimitFor`
 * indexes the config object by this union, so adding a bucket without its rule
 * (or renaming one on either side) is a compile error rather than a call site
 * quietly borrowing an unrelated rule the way `ssoAuthorizeIp` borrowed
 * `mcpOauthIp` (2026-09-05 review, FO3-7).
 */
export const RATE_LIMIT_BUCKETS = {
  loginIp: 'auth.login.ip',
  loginAccount: 'auth.login.account',
  refreshIp: 'auth.refresh.ip',
  refreshAccount: 'auth.refresh.account',
  bootstrapIp: 'auth.bootstrap.ip',
  ssoAuthorizeIp: 'auth.sso_authorize.ip',
  mcpOauthIp: 'mcp.oauth.ip',
  // Inbound: a program registering itself to sign in to the MCP endpoint.
  agentClientRegistrationIp: 'mcp.agent_client_registration.ip',
  mcpSecretWriteIp: 'mcp.secret_write.ip',
  mcpSecretWriteAccount: 'mcp.secret_write.account',
  executorDaemonIp: 'executor.daemon.ip',
  // A model host's connection challenge: one per connection, for every model
  // source on every computer behind one address.
  localInferenceChallengeIp: 'local_inference.challenge.ip',
  stepUpIp: 'auth.step_up.ip',
  stepUpAccount: 'auth.step_up.account',
  // Showing a secret's value, per person (docs/secret-management-spec.md).
  secretRevealAccount: 'secret.reveal.account',
  // Personal model subscriptions. `start` mints a device code at a shared
  // public client, and `poll` reaches the provider on Nessie's server IP —
  // unbounded, one member could get that client throttled for everyone.
  subscriptionDeviceIp: 'model_subscription.device.ip',
  subscriptionDeviceAccount: 'model_subscription.device.account',
  // Applied by the global hook (`resolveGlobalRateLimitBucket`), not by a
  // handler. The first four carry the thresholds of the in-process limiter
  // this replaced (FO3-3/FO4-1); the rest close the public-route coverage gap
  // (FO3-7/F5-5).
  threadMessageIp: 'api.thread_message.ip',
  mailboxDiscoverIp: 'api.mailbox_discover.ip',
  agentWriteIp: 'api.agent_write.ip',
  authMeIp: 'auth.me.ip',
  landingTeamsIp: 'auth.landing_teams.ip',
  hostsTeamIp: 'api.hosts_team.ip',
  triggerWebhookIp: 'trigger.webhook.ip',
  commsWebhookIp: 'comms.webhook.ip',
  boardSourceWebhookIp: 'board_source.webhook.ip',
  channelWebhookIp: 'channel.webhook.ip',
  // Handler-applied, keyed by the webhook rather than the address.
  channelWebhookHook: 'channel.webhook.hook',
  agentEmailInboundIp: 'agent_email.inbound.ip',
  executorDaemonSessionIp: 'executor.daemon_session.ip',
  // The one daemon route that carries bytes, with a body limit raised to a
  // 4 MiB image's base64: the session floor would let one IP send gigabytes.
  executorAttachmentIp: 'executor.attachment.ip',
  // Folder sync: the signed JSON routes, the download route, and the upload
  // part route, each apart.
  executorSyncIp: 'executor.sync.ip',
  executorSyncDownloadIp: 'executor.sync_download.ip',
  executorSyncBytesIp: 'executor.sync_bytes.ip',
  publicRouteIp: 'api.public.ip',
  // Dictation is handler-applied, not global: the transcription route is
  // authenticated, so it is limited per account as well as per IP.
  voiceTranscriptionIp: 'voice.transcription.ip',
  voiceTranscriptionAccount: 'voice.transcription.account',
  telephoneVerificationIp: 'telephone.verification.ip',
  telephoneVerificationAccount: 'telephone.verification.account',
  // Newsletter signup forms are handler-applied: the submit answers a refusal
  // in the form's own words, with 200, as the embed script expects.
  newsletterSubscribeIp: 'newsletter.subscribe.ip',
  newsletterSubscribeForm: 'newsletter.subscribe.form',
  newsletterSignupAddress: 'newsletter.signup.address',
  newsletterSubscribePlainIp: 'newsletter.subscribe.plain_ip',
  newsletterSignupAddressDay: 'newsletter.signup.address_day',
  newsletterChallengeIp: 'newsletter.challenge.ip',
  // Contact forms, likewise handler-applied, with buckets of their own.
  contactSubmitIp: 'contact.submit.ip',
  contactSubmitPlainIp: 'contact.submit.plain_ip',
  contactSubmitForm: 'contact.submit.form',
  contactMarketingAddress: 'contact.marketing.address',
  contactMarketingAddressDay: 'contact.marketing.address_day',
  contactChallengeIp: 'contact.challenge.ip',
  sharedDocumentIp: 'document.shared.ip',
  sharedDocumentToken: 'document.shared.token',
} as const

export type RateLimitBucketName = keyof typeof RATE_LIMIT_BUCKETS

/**
 * The one bucket→rule pairing. Every guard resolves its `{bucket, rule}` pair
 * through here instead of naming a bucket beside a hand-picked
 * `config.api.rateLimit.<something>`, so the two halves cannot drift apart.
 */
export const rateLimitFor = (
  config: NessieConfig,
  name: RateLimitBucketName,
): { bucket: string; rule: RateLimitRule } =>
  rateLimitForRules(config.api.rateLimit, name)

/**
 * The same pairing for a guard that is handed `config.api.rateLimit` rather
 * than the whole config (`requireFreshExecutorPasswordVerification`). It is
 * where `rateLimitFor` resolves to, so there is still one table lookup and one
 * compile-checked union — not a second, parallel pairing.
 */
export const rateLimitForRules = (
  rules: NessieConfig['api']['rateLimit'],
  name: RateLimitBucketName,
): { bucket: string; rule: RateLimitRule } => ({
  bucket: RATE_LIMIT_BUCKETS[name],
  rule: rules[name],
})

/**
 * Shared brute-force guard for the auth route family (issue #211). Sends the
 * 429 + Retry-After response and returns false when a limit trips; the client
 * IP is Fastify's resolved `request.ip`, which only honours
 * `X-Forwarded-For` when `NESSIE_API_TRUSTED_PROXY_HOPS` allows it
 * (api/src/index.ts trustProxy wiring) — forwarded headers are never trusted
 * otherwise.
 */
export const guardAuthRequest = async (
  rateLimiter: RateLimiter,
  ip: { bucket: string; rule: RateLimitRule },
  request: FastifyRequest,
  reply: FastifyReply,
  options: {
    /** The IP was already counted before resolving the presented cookie. */
    accountOnly?: boolean
    account?: { bucket: string; rule: RateLimitRule }
    accountIdentity?: string | null
    auditContext?: AuthorizedActionContext | null
    session?: { userId: string; organizationId: string } | null
  } = {},
): Promise<boolean> => {
  const result = await rateLimiter.guard({
    rules: {
      ...(options.accountOnly ? { account: ip } : { ip }),
      ...(options.account ? { account: options.account } : {}),
    },
    ip: request.ip,
    accountIdentity: options.accountIdentity ?? null,
    auditContext: options.auditContext ?? null,
    session: options.session ?? null,
    userAgent: request.headers['user-agent'] ?? null,
  })
  if (result.allowed) {
    return true
  }
  reply.header('retry-after', String(result.retryAfterSeconds))
  sendApiError(reply, 429, 'RATE_LIMITED', 'Too many requests')
  return false
}

/** Shared IP and account counters for telephone verification in Profile and MCP. */
export const guardTelephoneVerification = (
  rateLimiter: RateLimiter, config: NessieConfig, actor: AuthorizedActionContext,
  request: { ip: string; userAgent?: string | null },
) => rateLimiter.guard({
  rules: {
    ip: rateLimitFor(config, 'telephoneVerificationIp'),
    account: rateLimitFor(config, 'telephoneVerificationAccount'),
  },
  ip: request.ip,
  accountIdentity: actor.actor.actorId,
  auditContext: actor,
  userAgent: request.userAgent ?? null,
})

/** Per-owner guard for MCP secret writes: IP + actor account counters. */
export const guardMcpSecretWrite = async (
  rateLimiter: RateLimiter,
  rules: { mcpSecretWriteIp: RateLimitRule; mcpSecretWriteAccount: RateLimitRule },
  request: FastifyRequest,
  reply: FastifyReply,
  actorContext: Parameters<RateLimiter['guard']>[0]['auditContext'],
): Promise<boolean> => {
  const result = await rateLimiter.guard({
    rules: {
      ip: { bucket: RATE_LIMIT_BUCKETS.mcpSecretWriteIp, rule: rules.mcpSecretWriteIp },
      account: {
        bucket: RATE_LIMIT_BUCKETS.mcpSecretWriteAccount,
        rule: rules.mcpSecretWriteAccount,
      },
    },
    ip: request.ip,
    accountIdentity: actorContext?.actor.actorId ?? null,
    auditContext: actorContext ?? null,
    userAgent: request.headers['user-agent'] ?? null,
  })
  if (result.allowed) {
    return true
  }
  reply.header('retry-after', String(result.retryAfterSeconds))
  sendApiError(reply, 429, 'RATE_LIMITED', 'Too many requests')
  return false
}

/**
 * The route table the global hook applies, keyed by Fastify's route pattern.
 *
 * Rate limiting used to be two mechanisms: a hard-coded in-process `Map` in
 * `lib/rate-limit.ts` that the global hook applied to four routes, and this
 * Postgres-backed limiter that each auth handler opted into. They disagreed on
 * the store (per-replica vs shared), on IP canonicalisation (raw `request.ip`
 * vs IPv6 collapsed to its /64), and on where the thresholds lived — and both
 * governed `POST /api/auth/session` (2026-09-05 review, FO3-3/FO4-1). This is
 * the surviving table; the entries below are the four the in-process limiter
 * carried plus the public intakes that had nothing at all (FO3-7/F5-5).
 *
 * Routes that guard themselves in their handler (login, refresh, bootstrap,
 * SSO authorize, MCP OAuth, subscription device codes) are deliberately
 * absent: they stay on their own tighter bucket and, being public,
 * additionally count against `publicRouteIp`. The floor is additional, never a
 * replacement.
 */
const AGENT_WRITE_METHODS = new Set(['DELETE', 'PATCH', 'POST', 'PUT'])

const EXECUTOR_DAEMON_SESSION_ROUTES = new Set([
  '/api/executor-daemon/claim',
  '/api/executor-daemon/heartbeat',
  '/api/executor-daemon/descriptor',
  '/api/executor-daemon/commands/poll',
  '/api/executor-daemon/session-views',
  '/api/executor-daemon/session-authority',
  '/api/executor-daemon/commands/receipt',
  '/api/executor-daemon/t3/receipt',
  '/api/executor-daemon/t3/source-unavailable',
  '/api/executor-daemon/t3/operations',
  '/api/executor-daemon/t3/effect-authority',
  '/api/executor-daemon/t3/native-execution',
  '/api/executor-daemon/t3/catalog',
  '/api/executor-daemon/browser-cookie-imports/pending',
  '/api/executor-daemon/browser-cookie-imports/upload',
  // Connectionless team names: a signed batch read, priced like its siblings.
  '/api/executor-daemon/teams',
  '/api/executor-enrollments/submit',
  // Local inference uses the same already-paired machine class: only the claim
  // handshake and the executor-host and CLI-engine registrations stay on HTTP;
  // attempts, frames and heartbeats ride the host's signed socket.
  '/api/local-inference/daemon/claim',
  '/api/local-inference/daemon/executor-host',
  '/api/local-inference/daemon/executor-cli-host',
])

const POST_ROUTE_BUCKETS: ReadonlyMap<string, RateLimitBucketName> = new Map([
  // Open OAuth client registration writes a row per call.
  ['/mcp/oauth/register', 'agentClientRegistrationIp'],
  // The daemon pairing challenge. It used to guard itself in its handler, the
  // one of the seven daemon routes that did, so the pairing surface was split
  // between this table and a hand-written call (2026-09-05 review, FO3-3).
  ['/api/executor-daemon/challenge', 'executorDaemonIp'],
  // Public before the host key is proved, so still far tighter than its
  // signed follow-up requests: it must not become a host-id probing or
  // storage-flood path. It has a rule of its own because it is spent on every
  // connection, not once per pairing: a computer has a host per model source
  // (its own models, each ChatGPT plan, Claude Code, Codex) per team, and every
  // computer on a network shares one address. On the pairing rule's 60 per ten
  // minutes a deploy that dropped every socket, or one host that kept failing,
  // spent the allowance and left every computer there reconnecting.
  ['/api/local-inference/daemon/challenge', 'localInferenceChallengeIp'],
  // An image upload is parsed before its signature can be checked, and its
  // body may be 5.6 MB, so it gets a bucket sized to real traffic rather than
  // the daemon-session flood ceiling. Its per-executor attempt rate is the
  // handler's, after the signature (`@nessie/executor-manage`
  // executor-command-attachments.ts).
  ['/api/executor-daemon/commands/attachment', 'executorAttachmentIp'],
  ['/api/v1/messaging/threads/:threadId/messages', 'threadMessageIp'],
  ['/api/v1/comms/mailbox-connections/discover', 'mailboxDiscoverIp'],
  ['/api/triggers/webhook', 'triggerWebhookIp'],
  ['/api/triggers/:triggerId/webhook', 'triggerWebhookIp'],
  ['/api/comms/webhooks/slack', 'commsWebhookIp'],
  ['/api/comms/webhooks/google', 'commsWebhookIp'],
  ['/api/comms/apple-business/events/inbound', 'commsWebhookIp'],
  ['/api/comms/apple-business/events/delivery', 'commsWebhookIp'],
  ['/api/comms/webhooks/meta', 'commsWebhookIp'],
  ['/api/comms/webhooks/sms/inbound', 'commsWebhookIp'],
  ['/api/comms/webhooks/sms/status', 'commsWebhookIp'],
  ['/api/comms/webhooks/sms/regulatory', 'commsWebhookIp'],
  ['/api/voice/telephone/status', 'commsWebhookIp'],
  ['/api/voice/telephone/answer', 'commsWebhookIp'],
  ['/api/board-sources/webhooks/:provider', 'boardSourceWebhookIp'],
  ['/api/board-sources/webhooks/:provider/:token', 'boardSourceWebhookIp'],
  ['/api/channel-webhooks/:token', 'channelWebhookIp'],
  ['/api/integrations/email/inbound', 'agentEmailInboundIp'],
])

/**
 * Folder sync's routes (docs/standards/folder-sync.md → "Wire"). The byte
 * routes are a GET and a PUT, so they are matched here by method and path
 * rather than in the POST table. A download has no body to parse before its
 * signature and an initial sync makes one per file, so it has a wider bucket
 * than an 8 MiB upload part.
 */
const EXECUTOR_SYNC_PREFIX = '/api/executor-daemon/sync/'
const EXECUTOR_SYNC_DOWNLOAD_ROUTE = 'GET /api/executor-daemon/sync/pages/:pageId/versions/:versionId/bytes'
const EXECUTOR_SYNC_PART_ROUTE = 'PUT /api/executor-daemon/sync/uploads/:uploadId/parts/:partNumber'

/**
 * Which bucket governs this request, or null when nothing does.
 *
 * `isPublic` is the route's own `config.public` flag: every public route gets
 * the `publicRouteIp` floor unless the table names something tighter, so
 * coverage is a property of being public rather than of somebody remembering.
 */
export const resolveGlobalRateLimitBucket = (input: {
  isPublic: boolean
  method: string
  routePath: string
}): RateLimitBucketName | null => {
  const method = input.method.toUpperCase()
  const syncRoute = `${method} ${input.routePath}`
  if (syncRoute === EXECUTOR_SYNC_DOWNLOAD_ROUTE) return 'executorSyncDownloadIp'
  if (syncRoute === EXECUTOR_SYNC_PART_ROUTE) return 'executorSyncBytesIp'
  if (method === 'POST' && input.routePath.startsWith(EXECUTOR_SYNC_PREFIX)) return 'executorSyncIp'
  if (method === 'GET' && input.routePath === '/api/auth/me') return 'authMeIp'
  if (method === 'GET' && input.routePath === '/api/auth/landing-teams') return 'landingTeamsIp'
  // The one route that answers whether a team exists at a given address.
  if (method === 'GET' && input.routePath === '/api/hosts/team') return 'hostsTeamIp'
  if (method === 'POST') {
    const named = POST_ROUTE_BUCKETS.get(input.routePath)
    if (named) return named
    if (EXECUTOR_DAEMON_SESSION_ROUTES.has(input.routePath)) {
      return 'executorDaemonSessionIp'
    }
  }
  if (apiResourceTemplate(input.routePath).startsWith('/api/agents') && AGENT_WRITE_METHODS.has(method)) {
    return 'agentWriteIp'
  }
  return input.isPublic ? 'publicRouteIp' : null
}

/**
 * The API-wide per-IP check the global hook runs, built once from the shared
 * limiter and config. Sends the 429 + `Retry-After` itself and returns false
 * when a limit trips, matching `guardAuthRequest`.
 */
export const createGlobalRateLimitCheck = (deps: {
  config: NessieConfig
  rateLimiter: RateLimiter
}) => async (request: FastifyRequest, reply: FastifyReply): Promise<boolean> => {
  // `routeOptions` is populated by the router before `onRequest` runs, but a
  // request that matched no route reaches the 404 handler with no `url`; fall
  // back to the request path so such a request is still classified rather
  // than throwing.
  const routePath = request.routeOptions?.url
    ?? new URL(request.url, 'http://localhost').pathname
  const bucket = resolveGlobalRateLimitBucket({
    isPublic: request.routeOptions?.config?.public === true,
    method: request.method,
    routePath,
  })
  if (!bucket) return true
  return guardAuthRequest(
    deps.rateLimiter,
    rateLimitFor(deps.config, bucket),
    request,
    reply,
  )
}
