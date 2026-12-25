import type { SiteAgentChatInput } from '@nessie/schemas'

/**
 * What one assistant conversation keeps, forgets and says about a refusal. The web's provider and the
 * iOS and Android core (`mobile/src/core/services/assistant`) both follow it, so nothing here needs a page.
 */
type Message = SiteAgentChatInput['messages'][number]
type Progress = NonNullable<SiteAgentChatInput['progress']>

export type SiteAgentFailure = 'credits' | 'access' | 'billing' | 'service' | 'connection'

/** Only the API's authoritative credit refusal enables funding recovery. A 502 is never a balance. */
export const siteAgentRefusal = (status: number, code: string | null | undefined): SiteAgentFailure => {
  if (status === 402 && code === 'CREDITS_EXHAUSTED') return 'credits'
  if (status === 503 && code === 'BILLING_PAYMENT_PROVIDER_UNAVAILABLE') return 'billing'
  if (status === 401 || code === 'SITE_AGENT_SCOPE_REQUIRED') return 'access'
  return 'service'
}

/** Same-goal navigation receipts contain no record addresses, refs, field values or page-derived prose. */
export const appendSiteAgentProgress = (
  progress: Progress, input: Progress[number],
): Progress => [...progress, {
  fromRouteTemplate: input.fromRouteTemplate, toRouteTemplate: input.toRouteTemplate,
  action: input.action, status: input.status,
}].slice(-24)

/** Keep human-supplied context, but retire page-derived assistant prose and every live reference. */
export const retireSiteAgentConversation = (messages: Message[], goal: Message & { role: 'user' }): void => {
  const human = messages.filter((message) => message.role === 'user').slice(-20)
  if (!human.includes(goal)) human.push(goal)
  messages.splice(0, messages.length, ...human.slice(-20))
}

/** Retain active-task human details; retire the oldest assistant prose first. */
export const appendSiteAgentReply = (messages: Message[], reply: Message & { role: 'assistant' }): void => {
  messages.push(reply)
  while (messages.length > 20) {
    const oldestAssistant = messages.findIndex((message) => message.role === 'assistant')
    messages.splice(oldestAssistant >= 0 ? oldestAssistant : 0, 1)
  }
}
