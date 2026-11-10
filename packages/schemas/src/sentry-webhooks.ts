import { z } from 'zod'

const projectSlug = z.string().trim().min(1).max(200).regex(/^[a-z0-9_-]+$/)

/** Routing is by Sentry's structural project/issue identifiers, never error-message text. */
export const SentryWebhookSettingsSchema = z.object({
  organizationSlug: projectSlug,
  mode: z.enum(['new_issues', 'every_event']).default('new_issues'),
  projectId: z.string().uuid(),
  boardId: z.string().uuid(),
  bugTypeId: z.string().uuid(),
  routes: z.array(z.object({ projectSlug, epicId: z.string().uuid() }).strict()).min(1).max(100),
}).strict().superRefine((value, context) => {
  const seen = new Set<string>()
  value.routes.forEach((route, index) => {
    if (seen.has(route.projectSlug)) context.addIssue({ code: z.ZodIssueCode.custom,
      path: ['routes', index, 'projectSlug'], message: 'Each Sentry project has one destination.' })
    seen.add(route.projectSlug)
  })
})
export type SentryWebhookSettings = z.infer<typeof SentryWebhookSettingsSchema>

export const readSentryWebhookSettings = (value: unknown): SentryWebhookSettings | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('sentry' in value)) return null
  return SentryWebhookSettingsSchema.parse(value.sentry)
}

/** The bounded facts retained from a signed provider delivery. */
export const SentryWebhookEventSchema = z.object({
  issueId: z.string().regex(/^\d+$/),
  projectSlug,
  kind: z.enum(['issue', 'regression', 'event']),
  title: z.string().min(1).max(2000),
  shortId: z.string().max(200).optional(),
  seenAt: z.string().datetime({ offset: true }),
  firstSeen: z.string().datetime({ offset: true }).optional(),
  count: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  level: z.string().max(30),
  platform: z.string().max(100).optional(),
  release: z.string().max(500).optional(),
  eventId: z.string().regex(/^[a-f0-9]{32}$/).optional(),
}).strict()
export type SentryWebhookEvent = z.infer<typeof SentryWebhookEventSchema>
