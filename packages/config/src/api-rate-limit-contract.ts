import { z } from 'zod'

/** Compiled inbound buckets and thresholds; the fixed broker has this exact manifest. */
export const API_RATE_LIMIT_CONTRACT = {
  loginIp: { bucket: 'auth.login.ip', max: 10, windowMs: 600_000 },
  loginAccount: { bucket: 'auth.login.account', max: 5, windowMs: 600_000 },
  refreshIp: { bucket: 'auth.refresh.ip', max: 30, windowMs: 600_000 },
  refreshAccount: { bucket: 'auth.refresh.account', max: 20, windowMs: 600_000 },
  bootstrapIp: { bucket: 'auth.bootstrap.ip', max: 10, windowMs: 600_000 },
  mcpOauthIp: { bucket: 'mcp.oauth.ip', max: 20, windowMs: 600_000 },
  mcpSecretWriteIp: { bucket: 'mcp.secret_write.ip', max: 20, windowMs: 600_000 },
  mcpSecretWriteAccount: { bucket: 'mcp.secret_write.account', max: 10, windowMs: 600_000 },
  executorDaemonIp: { bucket: 'executor.daemon.ip', max: 60, windowMs: 600_000 },
  stepUpIp: { bucket: 'auth.step_up.ip', max: 10, windowMs: 600_000 },
  stepUpAccount: { bucket: 'auth.step_up.account', max: 5, windowMs: 600_000 },
  subscriptionDeviceIp: { bucket: 'model_subscription.device.ip', max: 240, windowMs: 600_000 },
  subscriptionDeviceAccount: { bucket: 'model_subscription.device.account', max: 120, windowMs: 600_000 },
  voiceTranscriptionIp: { bucket: 'voice.transcription.ip', max: 30, windowMs: 600_000 },
  voiceTranscriptionAccount: { bucket: 'voice.transcription.account', max: 20, windowMs: 600_000 },
  ssoAuthorizeIp: { bucket: 'auth.sso_authorize.ip', max: 20, windowMs: 600_000 },
  threadMessageIp: { bucket: 'api.thread_message.ip', max: 60, windowMs: 60_000 },
  mailboxDiscoverIp: { bucket: 'api.mailbox_discover.ip', max: 30, windowMs: 60_000 },
  agentWriteIp: { bucket: 'api.agent_write.ip', max: 60, windowMs: 60_000 },
  authMeIp: { bucket: 'auth.me.ip', max: 600, windowMs: 60_000 },
  landingTeamsIp: { bucket: 'auth.landing_teams.ip', max: 120, windowMs: 60_000 },
  hostsTeamIp: { bucket: 'api.hosts_team.ip', max: 60, windowMs: 60_000 },
  triggerWebhookIp: { bucket: 'trigger.webhook.ip', max: 120, windowMs: 60_000 },
  commsWebhookIp: { bucket: 'comms.webhook.ip', max: 600, windowMs: 60_000 },
  boardSourceWebhookIp: { bucket: 'board_source.webhook.ip', max: 600, windowMs: 60_000 },
  agentEmailInboundIp: { bucket: 'agent_email.inbound.ip', max: 600, windowMs: 60_000 },
  executorDaemonSessionIp: { bucket: 'executor.daemon_session.ip', max: 6_000, windowMs: 60_000 },
  executorAttachmentIp: { bucket: 'executor.attachment.ip', max: 120, windowMs: 60_000 },
  publicRouteIp: { bucket: 'api.public.ip', max: 1_200, windowMs: 60_000 },
} as const

export type ApiRateLimitBucketName = keyof typeof API_RATE_LIMIT_CONTRACT
export type ApiRateLimitBucket = typeof API_RATE_LIMIT_CONTRACT[ApiRateLimitBucketName]['bucket']
type Rule = { max: number; windowMs: number }

export type ApiRequestRateLimitHit = Readonly<{
  count: number; limit: number; windowMs: number; retryAfterSeconds: number; limited: boolean
}>
export type ApiRequestRateLimitWindow = Readonly<{
  bucket: ApiRateLimitBucket; limit: number; windowMs: number; windowStartMs: number;
  identities: number; hits: number; maxCount: number; limitedIdentities: number
}>
export type ApiRequestRateLimitCounter = ((input: Readonly<{
  bucket: ApiRateLimitBucket; keyHash: string
}>) => Promise<ApiRequestRateLimitHit>) & Readonly<{
  readWindows?: () => Promise<readonly ApiRequestRateLimitWindow[]>
}>
const hitSchema = z.object({ count: z.number().int().positive(), limit: z.number().int().positive(),
  windowMs: z.number().int().positive(), retryAfterSeconds: z.number().int().positive(),
  limited: z.boolean() }).strict()
const aggregate = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const windowSchema = z.object({ bucket: z.string(), limit: z.number().int().positive(),
  windowMs: z.number().int().positive(), windowStartMs: aggregate, identities: aggregate, hits: aggregate,
  maxCount: aggregate, limitedIdentities: aggregate }).strict()

export const compiledApiRateLimit = (bucket: string) => {
  const rule = Object.values(API_RATE_LIMIT_CONTRACT).find((value) => value.bucket === bucket)
  if (!rule) throw new Error('A compiled request-rate bucket is required.')
  return rule
}

export const parseApiRequestRateLimitHit = (bucket: string, input: unknown): ApiRequestRateLimitHit => {
  const rule = compiledApiRateLimit(bucket)
  const hit = hitSchema.parse(input)
  if (hit.limit !== rule.max || hit.windowMs !== rule.windowMs || hit.limited !== (hit.count > hit.limit)
    || hit.retryAfterSeconds > Math.ceil(rule.windowMs / 1000)) {
    throw new Error('The request counter returned a different compiled rule.')
  }
  return Object.freeze(hit)
}

export const parseApiRequestRateLimitWindows = (input: unknown): readonly ApiRequestRateLimitWindow[] => {
  const rows = z.array(windowSchema).length(Object.keys(API_RATE_LIMIT_CONTRACT).length).parse(input)
  const names = new Set<string>()
  const windows = rows.map((row) => {
    const rule = compiledApiRateLimit(row.bucket)
    if (names.has(row.bucket) || row.limit !== rule.max || row.windowMs !== rule.windowMs
      || row.windowStartMs % row.windowMs !== 0 || row.identities > row.hits || row.maxCount > row.hits
      || row.limitedIdentities > row.identities || (row.hits > 0 && (row.identities === 0 || row.maxCount === 0))) {
      throw new Error('The request summary returned a different compiled window.')
    }
    names.add(row.bucket)
    return Object.freeze({ ...row, bucket: rule.bucket })
  })
  return Object.freeze(windows)
}

export const API_RATE_LIMIT_DEFAULTS = Object.fromEntries(Object.entries(API_RATE_LIMIT_CONTRACT)
  .map(([name, { max, windowMs }]) => [name, Object.freeze({ max, windowMs })])) as
  Readonly<Record<ApiRateLimitBucketName, Readonly<Rule>>>

export const API_RATE_LIMIT_BUCKETS = Object.fromEntries(Object.entries(API_RATE_LIMIT_CONTRACT)
  .map(([name, { bucket }]) => [name, bucket])) as Readonly<{
    [Name in ApiRateLimitBucketName]: typeof API_RATE_LIMIT_CONTRACT[Name]['bucket']
  }>

for (const rule of Object.values(API_RATE_LIMIT_CONTRACT)) Object.freeze(rule)
Object.freeze(API_RATE_LIMIT_CONTRACT)
Object.freeze(API_RATE_LIMIT_DEFAULTS)
Object.freeze(API_RATE_LIMIT_BUCKETS)

/** Cutover refuses an override rather than applying a different limit silently. */
export const assertCompiledApiRateLimits = (rules: Readonly<Record<ApiRateLimitBucketName, Rule>>): void => {
  for (const [name, rule] of Object.entries(API_RATE_LIMIT_CONTRACT)) {
    const configured = rules[name as ApiRateLimitBucketName]
    if (!configured || configured.max !== rule.max || configured.windowMs !== rule.windowMs) {
      throw new Error(`The fixed request limiter requires the reviewed ${name} rule.`)
    }
  }
}
