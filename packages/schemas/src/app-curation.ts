import { z } from 'zod'
import { AppCategorySchema, HttpUrlSchema } from './apps.js'
import { CatalogClassificationSchema, CatalogContentReviewSchema } from './catalog-content-review.js'

export const AppCurationFieldsSchema = z.object({
  displayName: z.string().trim().min(1).max(120),
  shortDescription: z.string().trim().max(600),
  longDescription: z.string().max(20_000).nullable(),
  description: z.string().max(20_000), vendor: z.string().trim().max(200).nullable(),
  primaryCategory: AppCategorySchema, categories: z.array(AppCategorySchema).max(15),
  tags: z.array(z.string().trim().min(1).max(80)).max(30),
  aliases: z.array(z.string().trim().min(1).max(80)).max(30),
  websiteUrl: HttpUrlSchema.nullable(), documentationUrl: HttpUrlSchema.nullable(),
  repositoryUrl: HttpUrlSchema.nullable(),
}).strict()
export const AppCurationWriteSchema = AppCurationFieldsSchema.extend({
  revision: z.number().int().min(0), classification: CatalogClassificationSchema,
}).strict()
export const AppCurationRevisionParamsSchema = z.object({
  appId: z.string().uuid(), revisionId: z.string().uuid(),
}).strict()
export const AppCurationRecordSchema = z.object({
  appId: z.string().uuid(), revision: z.number().int(), fields: AppCurationFieldsSchema,
  classification: CatalogClassificationSchema, review: CatalogContentReviewSchema.nullable(),
  reviewCurrent: z.boolean(),
  candidate: z.object({
    id: z.string().uuid(), revision: z.number().int(), fields: AppCurationFieldsSchema,
    classification: CatalogClassificationSchema, review: CatalogContentReviewSchema.nullable(),
    reviewCurrent: z.boolean(), canApply: z.boolean(),
  }).nullable(),
})
export type AppCurationFields = z.infer<typeof AppCurationFieldsSchema>
export type AppCurationWrite = z.infer<typeof AppCurationWriteSchema>
export type AppCurationRecord = z.infer<typeof AppCurationRecordSchema>
