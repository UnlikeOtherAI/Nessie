import type { KelpieOperation } from '@nessie/schemas'

/** One grant decision at admission, queued delivery and continuation. */
export const kelpieToolPolicyAllows = (
  policy: unknown, operation: KelpieOperation | 'devices' | 'result',
): boolean => {
  const key = operation === 'extract' ? 'kelpie_collect' : operation === 'devices' ? 'kelpie_browsers'
    : operation === 'result' ? 'kelpie_job' : 'kelpie_browser'
  return !policy || typeof policy !== 'object' || Array.isArray(policy)
    || (policy as Record<string, unknown>)[key] !== false
}
