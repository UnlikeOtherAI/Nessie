import { redactDetectedSecrets } from '@nessie/schemas'

/**
 * What an incoming channel webhook's request body becomes as message text.
 *
 * Structural only: it reads well-known field names other tools already send
 * (Slack's `text`, Discord's `content`, a `title` beside a `message`) and never
 * interprets what the words mean. A body with none of them is shown as the JSON
 * it is, so a tool nobody has mapped (Grafana, Alertmanager, a home-made
 * script) still lands as something a person can read.
 */

/** The longest message a webhook posts; the rest is cut with an ellipsis. */
export const CHANNEL_WEBHOOK_CONTENT_MAX = 8_000

/** The request body as the route parsed it. */
export type ChannelWebhookBody =
  | { kind: 'json'; value: unknown }
  | { kind: 'text'; value: string }

export type ChannelWebhookContent =
  | { kind: 'content'; content: string }
  | { kind: 'empty' }

const TEXT_FIELDS = ['text', 'content', 'message', 'markdown'] as const

const truncate = (value: string): string =>
  value.length <= CHANNEL_WEBHOOK_CONTENT_MAX
    ? value
    : `${value.slice(0, CHANNEL_WEBHOOK_CONTENT_MAX - 1).trimEnd()}…`

const nonEmptyString = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null

// A fence inside the JSON would close the code block early and let the rest
// render as Markdown; a zero-width space between the backticks keeps it text.
const asCodeBlock = (value: unknown): string => {
  const json = JSON.stringify(value, null, 2).replaceAll('```', '``​`')
  const fenceOverhead = '```json\n\n```'.length
  const body = json.length + fenceOverhead <= CHANNEL_WEBHOOK_CONTENT_MAX
    ? json
    : `${json.slice(0, CHANNEL_WEBHOOK_CONTENT_MAX - fenceOverhead - 1)}…`
  return `\`\`\`json\n${body}\n\`\`\``
}

const fromObject = (value: Record<string, unknown>): string | null => {
  const title = nonEmptyString(value.title)
  const text = TEXT_FIELDS.map((field) => nonEmptyString(value[field])).find(Boolean) ?? null
  if (title && text) return `**${title}**\n\n${text}`
  return text ?? title
}

/**
 * The message a webhook body posts, or `empty` when it carries nothing to show.
 * Anything that looks like a credential is masked before it is stored, as an
 * agent's own output is: a stack trace with a token in it must not put the
 * token in front of the whole channel.
 */
export const channelWebhookContent = (body: ChannelWebhookBody): ChannelWebhookContent => {
  let content: string | null
  if (body.kind === 'text') {
    content = nonEmptyString(body.value)
  } else if (typeof body.value === 'string') {
    content = nonEmptyString(body.value)
  } else if (body.value && typeof body.value === 'object' && !Array.isArray(body.value)) {
    const object = body.value as Record<string, unknown>
    // A body that names a known field says what to show; blank, it shows
    // nothing. Only a body that names none is shown as its JSON.
    const named = ['title', ...TEXT_FIELDS].some((field) => typeof object[field] === 'string')
    content = named ? fromObject(object) : Object.keys(object).length === 0 ? null : asCodeBlock(object)
  } else if (Array.isArray(body.value)) {
    content = body.value.length === 0 ? null : asCodeBlock(body.value)
  } else {
    content = null
  }
  if (!content) return { kind: 'empty' }
  return { kind: 'content', content: truncate(redactDetectedSecrets(content)) }
}
