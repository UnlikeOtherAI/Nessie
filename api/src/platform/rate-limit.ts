/**
 * Platform facade for rate-limit buckets and route guards. Sections declare
 * `config.rateLimitBucket` on routes or invoke `guardAuthRequest` through here.
 */
export {
  createGlobalRateLimitCheck,
  guardAuthRequest,
  guardMcpSecretWrite,
  RATE_LIMIT_BUCKETS,
  rateLimitFor,
  rateLimitForRules,
  resolveGlobalRateLimitBucket,
  type RateLimitBucketName,
} from '../routes/auth-rate-limit.js'
export {
  createRateLimiter,
  type RateLimiter,
  type RateLimitRule,
} from '../services/rate-limit.js'
export { canonicalizeIpIdentity } from '../services/rate-limit-identity.js'
