import { z } from 'zod'

export const SiteAgentToolNameSchema = z.enum([
  'page_inspect', 'page_click', 'page_fill', 'page_blur', 'page_select', 'page_scroll', 'help_show', 'page_back', 'page_tool_execute',
  'page_screenshot',
])
const Ref = z.string().min(1).max(80)
const CapabilityFingerprint = z.string().regex(/^[a-f0-9]{64}$/)
export const SiteAgentToolDescriptorSchema = z.object({
  name: SiteAgentToolNameSchema, description: z.string().max(500), inputSchema: z.record(z.unknown()),
}).strict()
export const SiteAgentCapabilitySchema = z.object({
  ref: Ref, name: z.string().min(1).max(128), description: z.string().min(1).max(500),
  scope: z.object({ ref: Ref, name: z.string().max(160) }).strict().optional(),
  inputSchema: z.record(z.unknown()), annotations: z.object({
    readOnlyHint: z.boolean(), untrustedContentHint: z.boolean(), consequentialHint: z.boolean(),
  }).strict().optional(),
}).strict()
export const SiteAgentActionSchema = z.discriminatedUnion('name', [
  z.object({ name: z.literal('page_inspect'), arguments: z.object({
    limit: z.number().int().min(1).max(200).optional(),
    selectRef: Ref.optional(), optionOffset: z.number().int().min(0).max(20_000).optional(),
  }).strict().refine((value) => value.optionOffset === undefined || value.selectRef !== undefined,
    'Option paging requires an observed select reference') }).strict(),
  z.object({ name: z.literal('page_click'), arguments: z.object({ ref: Ref,
    gesture: z.enum(['primary', 'double', 'context']).optional(),
    modifiers: z.object({ shift: z.boolean().optional(), control: z.boolean().optional(),
      meta: z.boolean().optional() }).strict().optional(),
  }).strict() }).strict(),
  z.object({ name: z.literal('page_fill'), arguments: z.object({ fields: z.array(z.object({
    ref: Ref, value: z.string().max(4_000),
  }).strict()).min(1).max(1) }).strict() }).strict(),
  z.object({ name: z.literal('page_blur'), arguments: z.object({ ref: Ref }).strict() }).strict(),
  z.object({ name: z.literal('page_select'), arguments: z.object({
    ref: Ref, value: z.string().max(4_000),
  }).strict() }).strict(),
  z.object({ name: z.literal('page_scroll'), arguments: z.object({
    direction: z.enum(['up', 'down']), amount: z.number().int().min(1).max(2_000).optional(),
  }).strict() }).strict(),
  z.object({ name: z.literal('help_show'), arguments: z.object({
    mode: z.enum(['help', 'chat']).optional(),
  }).strict() }).strict(),
  z.object({ name: z.literal('page_back'), arguments: z.object({}).strict() }).strict(),
  z.object({ name: z.literal('page_tool_execute'), arguments: z.object({
    ref: Ref, capabilityFingerprint: CapabilityFingerprint, arguments: z.record(z.unknown()),
  }).strict() }).strict(),
  z.object({ name: z.literal('page_screenshot'), arguments: z.object({}).strict() }).strict(),
])
export const SiteAgentPageSchema = z.object({
  instanceId: z.string().uuid(),
  epoch: z.string().uuid(),
  routeTemplate: z.string().min(1).max(255).regex(/^\/[^?#]*$/),
  title: z.string().max(200),
  text: z.string().max(20_000),
  tools: z.array(SiteAgentToolDescriptorSchema).max(10),
  capabilityFingerprint: CapabilityFingerprint,
  capabilityStatus: z.enum(['ready', 'unavailable', 'truncated']),
  capabilities: z.array(SiteAgentCapabilitySchema).max(64),
}).strict().refine((page) => new Set(page.tools.map((tool) => tool.name)).size === page.tools.length,
  'Page tools must have distinct names')
const Messages = z.array(z.object({
  role: z.enum(['user', 'assistant']), content: z.string().min(1).max(4_000),
}).strict()).min(1).max(20).refine((messages) => messages.some((message) => message.role === 'user'),
  'A current human goal is required')
const ScreenshotMetadata = z.object({
  mime: z.literal('image/jpeg'), width: z.number().int().min(1).max(1280),
  height: z.number().int().min(1).max(900), pixelsAvailableToAssistant: z.literal(false),
  shownInChat: z.literal(true),
}).strict()
const ScreenshotErrorSchema = z.enum([
  'screenshot_unsupported_content', 'screenshot_unavailable', 'page_unavailable', 'cancelled',
  'stale_page', 'page_transition_pending', 'invalid_arguments',
])
const ToolResult = z.object({
  name: SiteAgentToolNameSchema,
  status: z.enum(['observed', 'dispatched', 'failed', 'outcome_unknown', 'unsupported']),
  value: z.unknown().optional(), error: z.string().max(255).optional(),
}).strict().superRefine((result, context) => {
  if (result.name === 'page_screenshot') {
    const invalidObserved = result.status === 'observed'
      && (result.error !== undefined || !ScreenshotMetadata.safeParse(result.value).success)
    const invalidOther = result.status !== 'observed' && (result.value !== undefined
      || (result.error !== undefined && !ScreenshotErrorSchema.safeParse(result.error).success))
    if (invalidObserved || invalidOther) {
      context.addIssue({ code: 'custom', message: 'Screenshot results contain metadata only' })
    }
  }
}).transform(({ value, error, ...result }) => ({ ...result,
  ...(value !== undefined ? { value } : {}), ...(error !== undefined ? { error } : {}),
}))

export const SITE_AGENT_PUBLICATION_CONTEXT_MAX_BYTES = 128_000
/** Refuse non-JSON/overdeep data rather than silently dropping evidence during serialization. */
const boundedPublicationJson = (value: unknown): boolean => {
  let visited = 0
  const ancestors = new Set<object>()
  const json = (part: unknown, depth: number): boolean => {
    if (++visited > 20_000 || depth > 16) return false
    if (part === null || typeof part === 'string' || typeof part === 'boolean') return true
    if (typeof part === 'number') return Number.isFinite(part)
    if (typeof part !== 'object' || ancestors.has(part)) return false
    if (!Array.isArray(part) && Object.getPrototypeOf(part) !== Object.prototype
      && Object.getPrototypeOf(part) !== null) return false
    if (Array.isArray(part) && Object.keys(part).length !== part.length) return false
    ancestors.add(part)
    const valid = Object.values(part).every((child) => json(child, depth + 1))
    ancestors.delete(part)
    return valid
  }
  try {
    return json(value, 0)
      && new TextEncoder().encode(JSON.stringify(value)).byteLength <= SITE_AGENT_PUBLICATION_CONTEXT_MAX_BYTES
  } catch { return false }
}
export const SiteAgentPublicationContextSchema = z.object({
  messages: Messages, result: ToolResult.nullable(),
}).strict().refine(boundedPublicationJson, 'Publication context must be complete bounded JSON')
const Continuation = z.object({ occurrenceId: z.string().uuid(), roundId: z.string().uuid() }).strict()
export const SiteAgentChatInputSchema = z.object({
  continuation: Continuation.optional(),
  page: SiteAgentPageSchema, messages: Messages, result: ToolResult.optional(),
  locale: z.string().min(2).max(35).regex(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/).optional(),
  progress: z.array(z.object({
    fromRouteTemplate: z.string().min(1).max(255).regex(/^\/[^?#]*$/),
    toRouteTemplate: z.string().min(1).max(255).regex(/^\/[^?#]*$/),
    action: SiteAgentToolNameSchema,
    status: z.enum(['observed', 'dispatched', 'failed', 'outcome_unknown', 'unsupported']),
  }).strict()).max(24).optional(),
}).strict().refine((input) => SiteAgentPublicationContextSchema.safeParse({
  messages: input.messages, result: input.result ?? null,
}).success, 'Current model context must be complete bounded JSON')
export const SiteAgentModelAnswerSchema = z.object({
  reply: z.string().max(8_000), action: SiteAgentActionSchema.optional(),
  turnState: z.enum(['needs_input', 'complete']).optional(),
  procedureCandidate: z.string().min(1).max(4_000).optional(),
}).strict()
export const SiteAgentChatResponseSchema = SiteAgentModelAnswerSchema.extend({
  continuation: Continuation.optional(),
  pageEpoch: z.string().uuid(), pageInstanceId: z.string().uuid(),
  observationId: z.string().uuid(), canTeach: z.boolean(),
})
export const SiteAgentPilotSchema = z.object({
  enabled: z.boolean(), canTeach: z.boolean(), installationPublicId: z.string().uuid().optional(),
  frameOrigin: z.string().url().optional(), apiOrigin: z.string().url().optional(),
}).strict()
export const SiteAgentEmbedBootstrapSchema = z.object({
  installationPublicId: z.string().uuid(), hostOrigin: z.string().url(), frameOrigin: z.string().url(),
  framePath: z.string().min(1).max(255),
}).strict()
export const SiteAgentEmbedConfigSchema = SiteAgentEmbedBootstrapSchema.extend({
  enabled: z.boolean(), canTeach: z.boolean(),
})
export const SiteAgentProcedureInputSchema = z.object({
  observationId: z.string().uuid(), pageEpoch: z.string().uuid(), candidate: z.string().min(1).max(4_000),
  page: SiteAgentPageSchema, context: SiteAgentPublicationContextSchema,
}).strict()
export type SiteAgentChatInput = z.infer<typeof SiteAgentChatInputSchema>
export type SiteAgentChatResponse = z.infer<typeof SiteAgentChatResponseSchema>
export type SiteAgentAction = z.infer<typeof SiteAgentActionSchema>
export type SiteAgentPage = z.infer<typeof SiteAgentPageSchema>
export type SiteAgentPublicationContext = z.infer<typeof SiteAgentPublicationContextSchema>
export type SiteAgentProcedureInput = z.infer<typeof SiteAgentProcedureInputSchema>

/** Value copy of exactly one current-page model request, never a cross-page accumulator. */
export const captureSiteAgentPublicationContext = (
  input: Pick<SiteAgentChatInput, 'messages' | 'result'>,
): SiteAgentPublicationContext => structuredClone(SiteAgentPublicationContextSchema.parse({
  messages: input.messages, result: input.result ?? null,
}))
