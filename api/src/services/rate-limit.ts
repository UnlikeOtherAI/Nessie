import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { compiledApiRateLimit, parseApiRequestRateLimitHit, parseApiRequestRateLimitWindows,
  type ApiRequestRateLimitCounter } from '@nessie/config'
import { rateLimitKeyHash, type RateLimitWindowSummary } from '@nessie/db'

import { emitAuditEvent } from './audit.js'
import { canonicalizeIpIdentity } from './rate-limit-identity.js'

export type RateLimitRule = { max: number; windowMs: number }
export type RateLimitDecision = {
  limited: boolean; bucket: string; count: number; limit: number; retryAfterSeconds: number
}
export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number }
type RateLimitLogger = { error: (msg: unknown, ...args: unknown[]) => void }
const consoleLogger: RateLimitLogger = { error: (msg, ...args) => console.error(msg, ...args) }

export class RateLimitUnavailableError extends Error {
  constructor() {
    super('The request limiter is unavailable.')
    this.name = 'RateLimitUnavailableError'
  }
}

/** The process owns its original BOOT counter; serving never opens deployment rows. */
export class RateLimiter {
  private readonly stats = { checks: 0, limited: 0, storeErrors: 0, limitedByBucket: new Map<string, number>() }
  private readonly bootedAt = new Date()

  constructor(
    private readonly prisma: PrismaClient,
    private readonly logger: RateLimitLogger = consoleLogger,
    private readonly counter?: ApiRequestRateLimitCounter,
  ) {}

  snapshot() {
    return { bootedAt: this.bootedAt.toISOString(), checks: this.stats.checks, limited: this.stats.limited,
      storeErrors: this.stats.storeErrors, limitedByBucket: Object.fromEntries(this.stats.limitedByBucket) }
  }

  async windowSummary(rules: Array<{ bucket: string; rule: RateLimitRule }>):
  Promise<RateLimitWindowSummary[] | null> {
    try {
      if (!this.counter?.readWindows) return null
      const wanted = new Set(rules.map(({ bucket, rule }) => {
        const compiled = compiledApiRateLimit(bucket)
        if (compiled.max !== rule.max || compiled.windowMs !== rule.windowMs) throw new RateLimitUnavailableError()
        return bucket
      }))
      return parseApiRequestRateLimitWindows(await this.counter.readWindows()).filter((row) => wanted.has(row.bucket))
    } catch {
      this.logger.error('[rate-limit] The original request-window summary is unavailable.')
      return null
    }
  }

  async check(bucket: string, rule: RateLimitRule, identity: string): Promise<RateLimitDecision> {
    this.stats.checks += 1
    try {
      const compiled = compiledApiRateLimit(bucket)
      if (!this.counter || compiled.max !== rule.max || compiled.windowMs !== rule.windowMs) {
        throw new RateLimitUnavailableError()
      }
      const hit = parseApiRequestRateLimitHit(bucket, await this.counter({ bucket: compiled.bucket,
        keyHash: rateLimitKeyHash(bucket, identity) }))
      if (hit.limited) {
        this.stats.limited += 1
        this.stats.limitedByBucket.set(bucket, (this.stats.limitedByBucket.get(bucket) ?? 0) + 1)
      }
      return { limited: hit.limited, bucket, count: hit.count, limit: hit.limit,
        retryAfterSeconds: hit.retryAfterSeconds }
    } catch {
      this.stats.storeErrors += 1
      this.logger.error('[rate-limit] The original request counter is unavailable; request refused.')
      throw new RateLimitUnavailableError()
    }
  }

  async guard(input: {
    rules: { ip: { bucket: string; rule: RateLimitRule }; account?: { bucket: string; rule: RateLimitRule } }
    ip: string
    accountIdentity?: string | null
    auditContext?: AuthorizedActionContext | null
    session?: { userId: string; organizationId: string } | null
    userAgent?: string | null
  }): Promise<RateLimitResult> {
    const decisions = [await this.check(input.rules.ip.bucket, input.rules.ip.rule,
      `ip:${canonicalizeIpIdentity(input.ip)}`)]
    if (input.rules.account && input.accountIdentity) decisions.push(await this.check(input.rules.account.bucket,
      input.rules.account.rule, `account:${input.accountIdentity}`))
    const denied = decisions.filter((decision) => decision.limited)
    if (!denied.length) return { allowed: true }
    if (decisions.some((decision) => decision.count === decision.limit + 1)) {
      await this.emitLockoutEvent({ decisions, ip: input.ip, auditContext: input.auditContext ?? null,
        userAgent: input.userAgent ?? null })
    }
    return { allowed: false, retryAfterSeconds: Math.max(...denied.map((decision) => decision.retryAfterSeconds)) }
  }

  private async emitLockoutEvent(input: {
    decisions: RateLimitDecision[]; ip: string; auditContext: AuthorizedActionContext | null; userAgent: string | null
  }): Promise<void> {
    const bucket = input.decisions[0]!.bucket
    const metadata = { counts: Object.fromEntries(input.decisions.map((decision) =>
      [decision.bucket, { count: decision.count, limit: decision.limit }])), ipHash: rateLimitKeyHash('audit.ip', input.ip) }
    if (!input.auditContext) {
      // An IP, account hint or cookie tuple cannot authorize a tenant audit row.
      this.logger.error('[rate-limit] Pre-authentication lockout.', metadata)
      return
    }
    try {
      await emitAuditEvent(this.prisma, { actorContext: input.auditContext, action: 'auth.rate_limit.lockout',
        resourceType: 'rate_limit', resourceId: bucket, outcome: 'denied', reason: 'rate limit exceeded', metadata,
        ipAddress: input.ip, userAgent: input.userAgent ?? undefined })
    } catch {
      // The request remains denied if its original Team audit source retired.
      this.logger.error('[rate-limit] Original Team lockout audit is unavailable.')
    }
  }
}

export const createRateLimiter = (
  prisma: PrismaClient,
  logger?: RateLimitLogger,
  counter?: ApiRequestRateLimitCounter,
): RateLimiter => new RateLimiter(prisma, logger, counter)
