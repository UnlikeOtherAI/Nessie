import type { SiteAgentChatInput } from '@nessie/schemas'

type Message = SiteAgentChatInput['messages'][number]
type Progress = NonNullable<SiteAgentChatInput['progress']>

/** Same-goal navigation receipts contain no record addresses, refs, field values or page-derived prose. */
export const appendSiteAgentProgress = (
  progress: Progress, input: Progress[number],
): Progress => [...progress, {
  fromRouteTemplate: input.fromRouteTemplate, toRouteTemplate: input.toRouteTemplate,
  action: input.action, status: input.status,
}].slice(-24)

/** A new page gets the person's current request, never the previous page's facts or assistant plan. */
export const retireSiteAgentConversation = (messages: Message[], goal: Message & { role: 'user' }): void => {
  messages.splice(0, messages.length, { role: goal.role, content: goal.content })
}

/** Longer bounded journeys must not evict the human request behind assistant updates. */
export const appendSiteAgentReply = (messages: Message[], reply: Message & { role: 'assistant' }): void => {
  messages.push(reply)
  if (messages.length <= 20) return
  const goal = [...messages].reverse().find((message) => message.role === 'user')
  const recent = messages.slice(-19)
  messages.splice(0, messages.length, ...(goal && !recent.includes(goal) ? [goal, ...recent] : messages.slice(-20)))
}
