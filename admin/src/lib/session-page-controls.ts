import { isSiteAgentVisible } from '@nessie/site-agent-browser'
import type { ExecutorSessionActionBody } from '@nessie/schemas'

/** Presentation fence only. Canonical admission remains mandatory for every dispatched operation. */
export const sessionPageControlBlocked = (root: HTMLElement | null, body: ExecutorSessionActionBody): boolean => {
  const control = body.kind === 'answer'
    ? [...root?.querySelectorAll('[data-session-request-id]') ?? []]
      .find((element) => element.getAttribute('data-session-request-id') === body.answer?.requestId)
    : root?.querySelector('[data-session-composer]')
  // Use the SDK's private/hidden/inert ancestry rules. A semantic registration
  // on the outer page must not make a human-only nested control automatable.
  return !root?.isConnected || !control || !isSiteAgentVisible(control)
    || control.getAttribute('data-session-action-blocked') !== 'false'
}
