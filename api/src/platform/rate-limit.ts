/**
 * Platform facade for rate-limit buckets and route guards. Sections declare
 * `config.rateLimitBucket` on routes or invoke `guardAuthRequest` through here.
 */
export {
  createGlobalRateLimitCheck,
  guardAuthRequest,
  RATE_LIMIT_BUCKETS,
  rateLimitFor,
  rateLimitForRules,
  resolveGlobalRateLimitBucket,
  type RateLimitBucketName,
} from '../routes/auth-rate-limit.js'
export type { RateLimiter, RateLimitRule } from '../services/rate-limit.js'
export { canonicalizeIpIdentity } from '../services/rate-limit-identity.js'
