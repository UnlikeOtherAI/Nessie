import { z } from 'zod'
import { TimestampSchema } from './schema-primitives.js'

export const NewsArticleSummarySchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  imageUrl: z.string().nullable(),
  youtubeUrl: z.string().nullable(),
  youtubeId: z.string().nullable(),
  publishedAt: TimestampSchema.nullable(),
  publicationVersion: z.number().int().nullable(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})
export const NewsArticleSchema = NewsArticleSummarySchema.extend({ body: z.string() })
export const NewsAttentionSchema = z.object({
  newest: NewsArticleSummarySchema.pick({ id: true, title: true, publicationVersion: true }).nullable(),
  unreadCount: z.number().int().nonnegative(),
  notificationsMuted: z.boolean(),
})
export type NewsArticleSummary = z.infer<typeof NewsArticleSummarySchema>
export type NewsArticle = z.infer<typeof NewsArticleSchema>
export type NewsAttention = z.infer<typeof NewsAttentionSchema>
