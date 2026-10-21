import { z } from 'zod'

/** A normalised BCP 47 language tag, such as `en`, `en-GB` or `vi`. */
export const ClientLanguageTagSchema = z.string()
  .trim()
  .min(2)
  .max(35)
  .regex(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/)
  .transform((value) => {
    const [language = value, ...subtags] = value.split('-')
    return [
      language.toLowerCase(),
      ...subtags.map((part, index) => (
        index === 0 && part.length === 2
          ? part.toUpperCase()
          : part.toLowerCase()
      )),
    ].join('-')
  })
export type ClientLanguageTag = z.infer<typeof ClientLanguageTagSchema>

export const ClientsTranslationModeSchema = z.enum(['off', 'on_request', 'automatic'])
export type ClientsTranslationMode = z.infer<typeof ClientsTranslationModeSchema>

export const CommsContactLanguageHandlingSchema = z.enum([
  'translation_allowed',
  'shared_language_required',
])
export type CommsContactLanguageHandling = z.infer<typeof CommsContactLanguageHandlingSchema>

export const CommsContactLanguagePolicySchema = z.object({
  languages: z.array(ClientLanguageTagSchema).max(16),
  preferredLanguage: ClientLanguageTagSchema.nullable(),
  handling: CommsContactLanguageHandlingSchema,
  revision: z.number().int().positive(),
}).strict().superRefine((value, context) => {
  if (value.preferredLanguage && !value.languages.includes(value.preferredLanguage)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['preferredLanguage'],
      message: 'The preferred language must be one of the client languages',
    })
  }
})
export type CommsContactLanguagePolicy = z.infer<typeof CommsContactLanguagePolicySchema>

export const UpdateCommsContactLanguagePolicySchema = CommsContactLanguagePolicySchema
export type UpdateCommsContactLanguagePolicy = z.infer<
  typeof UpdateCommsContactLanguagePolicySchema
>

export const CommsTranslationModelOptionSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  providerDisplayName: z.string().min(1),
  displayName: z.string().min(1),
}).strict()
export type CommsTranslationModelOption = z.infer<typeof CommsTranslationModelOptionSchema>

export const CommsTranslationSettingsSchema = z.object({
  teamId: z.string().uuid(),
  enabled: z.boolean(),
  provider: z.string().min(1).nullable(),
  model: z.string().min(1).nullable(),
  revision: z.number().int().positive(),
  canManage: z.boolean(),
  availableModels: z.array(CommsTranslationModelOptionSchema),
}).strict()
export type CommsTranslationSettings = z.infer<typeof CommsTranslationSettingsSchema>

export const UpdateCommsTranslationSettingsSchema = z.object({
  enabled: z.boolean(),
  provider: z.string().trim().min(1).nullable(),
  model: z.string().trim().min(1).nullable(),
  expectedRevision: z.number().int().positive(),
}).strict().superRefine((value, context) => {
  if (value.enabled && (!value.provider || !value.model)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['model'],
      message: 'An enabled translation policy requires a provider and model',
    })
  }
  if ((value.provider === null) !== (value.model === null)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['model'],
      message: 'Provider and model must be selected together',
    })
  }
})
export type UpdateCommsTranslationSettings = z.infer<
  typeof UpdateCommsTranslationSettingsSchema
>

export const CommsConversationTranslationModeSchema = z.enum([
  'inherit',
  'translate',
  'original',
])
export type CommsConversationTranslationMode = z.infer<
  typeof CommsConversationTranslationModeSchema
>

export const CommsConversationTranslationStateSchema = z.object({
  mode: CommsConversationTranslationModeSchema,
  targetLanguage: ClientLanguageTagSchema.nullable(),
  active: z.boolean(),
  available: z.boolean(),
}).strict()
export type CommsConversationTranslationState = z.infer<
  typeof CommsConversationTranslationStateSchema
>

export const UpdateCommsConversationTranslationStateSchema = z.object({
  mode: CommsConversationTranslationModeSchema,
  targetLanguage: ClientLanguageTagSchema.nullable(),
}).strict().superRefine((value, context) => {
  if (value.mode === 'translate' && value.targetLanguage === null) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['targetLanguage'],
      message: 'Translation requires a target language',
    })
  }
})
export type UpdateCommsConversationTranslationState = z.infer<
  typeof UpdateCommsConversationTranslationStateSchema
>

export const TranslateCommsMessageInputSchema = z.object({
  targetLanguage: ClientLanguageTagSchema,
}).strict()
export type TranslateCommsMessageInput = z.infer<typeof TranslateCommsMessageInputSchema>

export const TranslateCommsReplyInputSchema = z.object({
  body: z.string().trim().min(1).max(20_000),
  targetLanguage: ClientLanguageTagSchema,
}).strict()
export type TranslateCommsReplyInput = z.infer<typeof TranslateCommsReplyInputSchema>

/**
 * The operator-language source retained beside a translated outbound message.
 * `CommsMessage.body` remains the exact text sent to the client.
 */
export const CommsReplyTranslationSourceSchema = z.object({
  body: z.string().max(100_000).refine((value) => value.trim().length > 0, 'The source needs words'),
  sourceLanguage: ClientLanguageTagSchema,
  targetLanguage: ClientLanguageTagSchema,
}).strict()
export type CommsReplyTranslationSource = z.infer<typeof CommsReplyTranslationSourceSchema>

export const CommsTranslationResultSchema = z.object({
  sourceLanguage: ClientLanguageTagSchema,
  targetLanguage: ClientLanguageTagSchema,
  body: z.string().min(1),
  cached: z.boolean(),
  provider: z.string().min(1),
  model: z.string().min(1),
}).strict()
export type CommsTranslationResult = z.infer<typeof CommsTranslationResultSchema>
