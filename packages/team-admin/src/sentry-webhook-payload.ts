import { createHash } from 'node:crypto'
import { z } from 'zod'
import { SentryWebhookEventSchema, type SentryWebhookEvent, type SentryWebhookSettings } from '@nessie/schemas'

const text = z.string().min(1)
const id = z.union([text, z.number().int().nonnegative()]).transform(String)
const issuePayload = z.object({ action: text, data: z.object({ issue: z.object({
  id, shortId: text.optional(), title: text, level: text, platform: text.optional(),
  web_url: z.string().url(), project: z.object({ slug: text }),
  substatus: z.string().optional(), count: z.coerce.number().int().nonnegative().optional(),
  firstSeen: text, lastSeen: text,
}) }) })
const errorPayload = z.object({ action: z.literal('created'), data: z.object({ error: z.object({
  issue_id: id, event_id: text, title: text, level: text, platform: text.optional(),
  url: z.string().url(), datetime: text, release: z.union([text, z.object({ version: text })]).nullish(),
}) }) })

const sentryUrl = (value: string): URL => {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password
    || !(url.hostname === 'sentry.io' || url.hostname.endsWith('.sentry.io'))) {
    throw new Error('SENTRY_WEBHOOK_ORGANIZATION_MISMATCH')
  }
  return url
}

/** Provider fields only; actor profiles, request headers and exception locals never enter a task or run. */
export const decodeSentryWebhook = (
  resource: string | undefined, body: unknown, settings: SentryWebhookSettings,
): SentryWebhookEvent | null => {
  if (resource === 'issue') {
    const parsed = issuePayload.parse(body)
    const issue = parsed.data.issue
    const regression = parsed.action === 'unresolved' && issue.substatus === 'regressed'
    if (parsed.action !== 'created' && !regression) return null
    const url = sentryUrl(issue.web_url)
    if (url.hostname !== settings.organizationSlug + '.sentry.io'
      && !url.pathname.startsWith('/organizations/' + settings.organizationSlug + '/')) {
      throw new Error('SENTRY_WEBHOOK_ORGANIZATION_MISMATCH')
    }
    return SentryWebhookEventSchema.parse({
      issueId: issue.id, projectSlug: issue.project.slug, kind: regression ? 'regression' : 'issue',
      shortId: issue.shortId, title: issue.title, level: issue.level, platform: issue.platform,
      seenAt: new Date(issue.lastSeen).toISOString(),
      firstSeen: new Date(issue.firstSeen).toISOString(), count: issue.count,
    })
  }
  if (resource !== 'error' || settings.mode !== 'every_event') return null
  const error = errorPayload.parse(body).data.error
  const url = sentryUrl(error.url)
  const segments = url.pathname.split('/')
  if (segments[1] !== 'api' || segments[2] !== '0' || segments[3] !== 'projects'
    || segments[4] !== settings.organizationSlug || segments[6] !== 'events' || !segments[5]) {
    throw new Error('SENTRY_WEBHOOK_ORGANIZATION_MISMATCH')
  }
  return SentryWebhookEventSchema.parse({
    issueId: error.issue_id, projectSlug: segments[5], kind: 'event', title: error.title, level: error.level,
    platform: error.platform, seenAt: new Date(error.datetime).toISOString(), eventId: error.event_id,
    release: typeof error.release === 'string' ? error.release : error.release?.version,
  })
}

export const sentryIssueUrl = (settings: SentryWebhookSettings, event: SentryWebhookEvent): string =>
  'https://' + settings.organizationSlug + '.sentry.io/issues/' + event.issueId + '/'

/** RFC 4122 UUIDv5: the same board and Sentry issue name one native ticket, including concurrent retries. */
export const sentryTaskId = (input: {
  organizationId: string; boardId: string; sentryOrganization: string; projectSlug: string; issueId: string
}): string => {
  const namespace = Buffer.from('6ba7b8109dad11d180b400c04fd430c8', 'hex')
  const bytes = createHash('sha1').update(namespace).update('nessie:sentry:' + JSON.stringify([
    input.organizationId, input.boardId, input.sentryOrganization, input.projectSlug, input.issueId,
  ])).digest().subarray(0, 16)
  bytes[6] = (bytes[6]! & 15) | 80
  bytes[8] = (bytes[8]! & 63) | 128
  const value = bytes.toString('hex')
  return [value.slice(0, 8), value.slice(8, 12), value.slice(12, 16), value.slice(16, 20), value.slice(20)].join('-')
}

/** Repeated error events share one initial analysis; regressions have at most one follow-up per UTC day. */
export const sentryAnalysisKey = (taskId: string, event: SentryWebhookEvent): string =>
  'sentry:issue:' + taskId + ':' + (event.kind === 'regression' ? 'regression:' + event.seenAt.slice(0, 10) : 'initial')
