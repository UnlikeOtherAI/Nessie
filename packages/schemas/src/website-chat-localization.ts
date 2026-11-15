import { z } from 'zod'

import { canonicalChatLocale, WEBSITE_CHAT_TEXT_KEYS, type WebsiteChatTextKey } from './website-chat-locales.js'
export * from './website-chat-locales.js'

export const WebsiteChatLocaleSchema = z.string().trim().min(2).max(64)
  .refine((value) => canonicalChatLocale(value) !== null, 'Use a language tag such as cs or fr-CA')
  .transform((value) => canonicalChatLocale(value)!)

const text = z.string().trim().min(1).max(300)
const key = z.string().trim().min(1).max(200)
export const WebsiteChatTextsSchema = z.object(Object.fromEntries(
  WEBSITE_CHAT_TEXT_KEYS.map((name) => [name, (name === 'label' ? text.max(40)
    : name === 'title' ? text.max(60) : text).optional()]),
) as Record<WebsiteChatTextKey, z.ZodOptional<z.ZodString>>).strict()
export type WebsiteChatTexts = z.infer<typeof WebsiteChatTextsSchema>

export const WebsiteChatLocalizationSchema = z.object({
  mode: z.enum(['nessie', 'website']).default('nessie'),
  fallbackLanguage: WebsiteChatLocaleSchema.default('en-GB'),
  translations: z.record(WebsiteChatLocaleSchema, WebsiteChatTextsSchema)
    .refine((value) => Object.keys(value).length <= 30, 'At most 30 languages').default({}),
  keys: z.object(Object.fromEntries(
    WEBSITE_CHAT_TEXT_KEYS.map((name) => [name, key.optional()]),
  ) as Record<WebsiteChatTextKey, z.ZodOptional<z.ZodString>>).strict().default({}),
}).strict()
export type WebsiteChatLocalization = z.infer<typeof WebsiteChatLocalizationSchema>

