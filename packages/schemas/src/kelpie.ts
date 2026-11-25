import { z } from 'zod'
import { BrowserControlRequestSchema, type BrowserControlRequest } from '@unlikeotherai/kelpie-shared/browser-control'
import { KelpieOperationInputSchema } from './kelpie-input.js'
export { KelpieOperationInputSchema } from './kelpie-input.js'
export const KelpieBrowserControlRequestSchema = z.custom<BrowserControlRequest>(
  value => BrowserControlRequestSchema.safeParse(value).success,
  'Invalid shared browser-control request.',
).transform(value => BrowserControlRequestSchema.parse(value) as BrowserControlRequest)

export const KELPIE_PROTOCOL = 1
export const KELPIE_MAX_FRAME_BYTES = 1024 * 1024
export const KELPIE_MAX_OUTPUT_BYTES = 768 * 1024
export const KELPIE_HEARTBEAT_MS = 10_000
export const KELPIE_LIVENESS_MS = 35_000
export const KelpieOwnerSchema = z.object({
  issuer: z.string().url().max(500), subject: z.string().min(1).max(200),
}).strict()
export type KelpieOwner = z.infer<typeof KelpieOwnerSchema>
export const KelpieLifecycleSchema = z.enum(['ready', 'standby', 'paused', 'signed_out'])
export const KelpieCapabilitySchema = z.enum(['browser.control', 'browser.control.v1', 'page.extract', 'browser.present.v1'])
export const KelpieOperationSchema = z.enum([
  'control', 'tabs', 'open', 'navigate', 'snapshot', 'click', 'type', 'scroll', 'back', 'forward', 'reload', 'extract', 'present',
])
export type KelpieOperation = z.infer<typeof KelpieOperationSchema>
const JsonObjectSchema = z.record(z.unknown()).refine(value => {
  try { return new TextEncoder().encode(JSON.stringify(value)).length <= KELPIE_MAX_OUTPUT_BYTES }
  catch { return false }
}, 'Kelpie JSON exceeds the output limit.')
const GenerationSchema = z.string().uuid()
export const KelpieHelloSchema = z.object({
  type: z.literal('hello'), protocol: z.literal(KELPIE_PROTOCOL), ticket: z.string().min(1).max(16_384),
  installationId: z.string().uuid(), label: z.string().trim().min(1).max(120),
  platform: z.enum(['macos', 'windows', 'linux', 'ios', 'android']),
  capabilities: z.array(KelpieCapabilitySchema).max(4), lifecycle: KelpieLifecycleSchema, modelReady: z.boolean(),
  modelInstalled: z.boolean(), modelCapabilities: z.array(z.literal('text')).max(1), delegatedBrowsing: z.literal(false),
}).strict().refine(value => {
  const presenter = value.capabilities.includes('browser.present.v1')
  return (!presenter || value.platform === 'macos' || value.platform === 'windows')
    && (value.lifecycle !== 'standby' || presenter)
}, 'Standby requires desktop window presentation.')
export type KelpieHello = z.infer<typeof KelpieHelloSchema>
export const KelpieNativeFrameSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('auth'), generation: GenerationSchema, ticket: z.string().min(1).max(16_384) }).strict(),
  z.object({ type: z.literal('heartbeat'), generation: GenerationSchema,
    lifecycle: KelpieLifecycleSchema, modelReady: z.boolean(), modelInstalled: z.boolean(),
    modelCapabilities: z.array(z.literal('text')).max(1), delegatedBrowsing: z.literal(false) }).strict(),
  z.object({ type: z.literal('event'), generation: GenerationSchema, jobId: z.string().uuid(),
    attemptId: z.string().uuid(), seq: z.number().int().positive().max(2_147_483_647),
    state: z.enum(['accepted', 'progress', 'completed', 'failed', 'cancelled']),
    output: JsonObjectSchema.optional(), error: z.string().max(2000).optional() }).strict(),
])
export type KelpieNativeFrame = z.infer<typeof KelpieNativeFrameSchema>
export type KelpieEvent = Extract<KelpieNativeFrame, { type: 'event' }>
export const KelpieCommandSchema = z.object({
  type: z.literal('command'), generation: GenerationSchema,
  jobId: z.string().uuid(), attemptId: z.string().uuid(),
  seq: z.number().int().positive(), deadline: z.string().datetime(), operation: KelpieOperationSchema,
  tabId: z.string().min(1).max(200).nullable(), tabVersion: z.string().min(1).max(200).nullable(),
  input: JsonObjectSchema,
}).strict().superRefine((value, ctx) => {
  const isControl = value.operation === 'control'
  const controlInput = isControl
    ? z.object({ request: KelpieBrowserControlRequestSchema }).strict().safeParse(value.input)
    : null
  const legacyInput = !isControl
    ? KelpieOperationInputSchema.safeParse({ operation: value.operation, input: value.input }) : null
  if (!(isControl ? controlInput?.success : legacyInput?.success)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid arguments for this Kelpie operation.', path: ['input'] })
  }
  const request = controlInput?.success ? controlInput.data.request : null
  const unbound = isControl && request && ['capabilities', 'documentation', 'tabs.list', 'tabs.new'].includes(request.method)
  if (isControl && request?.tabId && request.tabId !== value.tabId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Request tab must match the pinned tab.', path: ['input', 'request', 'tabId'] })
  }
  if (isControl && unbound && (value.tabId !== null || value.tabVersion !== null)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'This browser request cannot bind an existing tab.' })
  }
  if (isControl && !unbound && (!value.tabId || !value.tabVersion || request?.tabId !== value.tabId)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'A matching tab and document version are required.' })
  }
  const windowOrTabs = ['present', 'tabs', 'open'].includes(value.operation)
  if (!isControl && !windowOrTabs && (!value.tabId || !value.tabVersion)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'A tab and its document version are required.' })
  }
  if (windowOrTabs && (value.tabId !== null || value.tabVersion !== null)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'This operation cannot bind an existing tab.' })
  }
}).transform(value => value.operation === 'control'
  ? { ...value, input: { request: KelpieBrowserControlRequestSchema.parse(value.input.request) } }
  : value)
export type KelpieCommand = z.infer<typeof KelpieCommandSchema>
export const KelpieServerFrameSchema = z.union([
  z.object({ type: z.literal('welcome'), protocol: z.literal(1), deviceId: z.string().uuid(),
    generation: GenerationSchema, heartbeatMs: z.literal(KELPIE_HEARTBEAT_MS),
    maxFrameBytes: z.literal(KELPIE_MAX_FRAME_BYTES) }).strict(),
  KelpieCommandSchema,
  z.object({ type: z.literal('cancel'), generation: GenerationSchema, jobId: z.string().uuid(),
    attemptId: z.string().uuid(), seq: z.number().int().positive() }).strict(),
  z.object({ type: z.literal('ack'), generation: GenerationSchema, jobId: z.string().uuid(),
    attemptId: z.string().uuid(), seq: z.number().int().positive() }).strict(),
])
export type KelpieServerFrame = z.infer<typeof KelpieServerFrameSchema>
export const KelpieAccountDeviceSchema = z.object({
  id: z.string().uuid(), installationId: z.string().uuid(), label: z.string(), platform: z.string(),
  capabilities: z.array(KelpieCapabilitySchema), status: z.enum(['ready', 'standby', 'paused', 'signed_out', 'offline', 'revoked']),
  modelReady: z.boolean(), modelInstalled: z.boolean(), modelCapabilities: z.array(z.literal('text')),
  delegatedBrowsing: z.literal(false), lastSeenAt: z.string().datetime(),
}).strict()
export type KelpieAccountDevice = z.infer<typeof KelpieAccountDeviceSchema>
export const KelpieJobSchema = z.object({
  id: z.string().uuid(), deviceId: z.string().uuid(), teamId: z.string().uuid(), runId: z.string().uuid(),
  agentId: z.string().uuid(), threadId: z.string().uuid(), toolCallId: z.string(), operation: KelpieOperationSchema,
  tabId: z.string().nullable(), tabVersion: z.string().nullable(),
  state: z.enum(['queued', 'accepted', 'progress', 'completed', 'failed', 'cancelled', 'expired']),
  output: JsonObjectSchema.nullable(), error: z.string().nullable(), deadline: z.string().datetime(),
  createdAt: z.string().datetime(), finishedAt: z.string().datetime().nullable(),
}).strict()
export type KelpieJob = z.infer<typeof KelpieJobSchema>
export const KelpieJobSummarySchema = KelpieJobSchema.pick({
  id: true, deviceId: true, threadId: true, operation: true, state: true, createdAt: true, finishedAt: true,
}).extend({ cancelling: z.boolean() }).strict()
export type KelpieJobSummary = z.infer<typeof KelpieJobSummarySchema>
