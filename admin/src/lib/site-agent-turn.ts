import type { SiteAgentChatInput } from '@nessie/schemas'
import { SITE_AGENT_SCREENSHOT_MAX_BYTES, SITE_AGENT_SCREENSHOT_MAX_HEIGHT,
  SITE_AGENT_SCREENSHOT_MAX_WIDTH } from '@nessie/site-agent-browser'

type Message = SiteAgentChatInput['messages'][number]
type Progress = NonNullable<SiteAgentChatInput['progress']>

export type SiteAgentScreenshotPreview = { dataUrl: string; width: number; height: number }
const screenshotErrors = new Set([
  'screenshot_unsupported_content', 'screenshot_unavailable', 'page_unavailable', 'cancelled',
  'stale_page', 'page_transition_pending', 'invalid_arguments',
])

/** Keep screenshot bytes in the browser UI; only truthful bounded metadata enters chat inference. */
export const splitSiteAgentScreenshotResult = (
  input: NonNullable<SiteAgentChatInput['result']>,
): { result: NonNullable<SiteAgentChatInput['result']>; preview: SiteAgentScreenshotPreview | null } => {
  if (input.name !== 'page_screenshot') return { result: input, preview: null }
  if (input.status !== 'observed') {
    return { result: { name: input.name, status: input.status,
      ...(input.error && screenshotErrors.has(input.error) ? { error: input.error } : {}) }, preview: null }
  }
  if (typeof input.value !== 'object' || input.value === null) {
    return { result: { name: input.name, status: 'unsupported', error: 'screenshot_unavailable' }, preview: null }
  }
  const captured = input.value as Record<string, unknown>
  const maxDataUrlLength = Math.ceil(SITE_AGENT_SCREENSHOT_MAX_BYTES * 4 / 3) + 64
  const valid = captured.mime === 'image/jpeg' && typeof captured.dataUrl === 'string'
    && captured.dataUrl.length <= maxDataUrlLength
    && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(captured.dataUrl)
    && Number.isInteger(captured.width) && Number(captured.width) > 0
    && Number(captured.width) <= SITE_AGENT_SCREENSHOT_MAX_WIDTH
    && Number.isInteger(captured.height) && Number(captured.height) > 0
    && Number(captured.height) <= SITE_AGENT_SCREENSHOT_MAX_HEIGHT
  if (!valid) return { result: { name: input.name, status: 'unsupported', error: 'screenshot_unavailable' }, preview: null }
  const width = Number(captured.width)
  const height = Number(captured.height)
  return {
    result: { name: input.name, status: 'observed', value: {
      mime: 'image/jpeg', width, height, pixelsAvailableToAssistant: false, shownInChat: true,
    } },
    preview: { dataUrl: captured.dataUrl as string, width, height },
  }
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

/** Longer bounded journeys must not evict the human request behind assistant updates. */
export const appendSiteAgentReply = (messages: Message[], reply: Message & { role: 'assistant' }): void => {
  messages.push(reply)
  if (messages.length <= 20) return
  const goal = [...messages].reverse().find((message) => message.role === 'user')
  const recent = messages.slice(-19)
  messages.splice(0, messages.length, ...(goal && !recent.includes(goal) ? [goal, ...recent] : messages.slice(-20)))
}
