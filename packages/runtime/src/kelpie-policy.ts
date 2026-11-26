import type { KelpieOperation } from '@nessie/schemas'

export const kelpieOperationCapability = (operation: string) => {
  switch (operation) {
    case 'present': return 'browser.present.v1'
    case 'control': return 'browser.control.v1'
    case 'extract': return 'page.extract'
    default: return 'browser.control'
  }
}

/** One grant decision at admission, queued delivery and continuation. */
export const kelpieToolPolicyAllows = (
  policy: unknown, operation: KelpieOperation | 'devices' | 'result',
): boolean => {
  const key = operation === 'extract' ? 'kelpie_collect' : ['devices', 'present'].includes(operation) ? 'kelpie_browsers'
    : operation === 'result' ? 'kelpie_job' : 'kelpie_browser'
  return !policy || typeof policy !== 'object' || Array.isArray(policy)
    || (policy as Record<string, unknown>)[key] !== false
}
