import { z } from 'zod'
import { defineInternalEvent } from '../internal-event-definition.js'

export const SUPPORT_TRIAGE = 'clients.support_triage'
export const SUPPORT_INTAKE = 'clients_support_report'
export const TriageState = z.enum(['pending', 'needs_info', 'assessed', 'dismissed'])
const id = z.string().uuid()
const fact = z.string().trim().min(1).max(1200)
export const SupportReportSchema = z.object({
  conversationId: id, messageId: id,
  action: z.enum(['compare', 'create', 'attach', 'dismiss']),
  taskId: id.optional(), title: z.string().trim().min(1).max(160).optional(),
  reason: fact.optional(), comparisonRevision: z.string().length(24).optional(),
  evidence: z.array(z.object({
    provider: z.enum(['sentry', 'posthog']),
    reference: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
  }).strict()).max(8).optional(),
}).strict()
export type SupportReport = z.infer<typeof SupportReportSchema>
export const SupportTargetSchema = z.object({
  endpointId: id.describe('The managed Clients channel handing reports to engineering.'),
  projectId: id.describe('The project that owns the internal ticket.'),
  boardId: id.describe('A native board of that project.'),
  instructions: z.object({
    general: z.string().trim().min(1).max(4000).describe('Guidance for technical triage.') }).strict()
    .optional().describe('How to assess the issue without starting work.'),
})
export const SupportDispatch = z.object({ organizationId: id, supportReportId: id, retryOf: id.optional() }).strict()
export type SupportDispatchJob = z.infer<typeof SupportDispatch>
export const SupportDelivery = z.object({ taskId: id, reportId: id }).strict()
export const SupportAssessment = z.object({
  disposition: z.enum(['assessed', 'needs_info', 'dismissed']),
  reproduction: fact, impact: fact, unknowns: fact, recommendation: fact,
  acceptance: z.string().trim().min(1).max(160),
}).strict()
export const SUPPORT_EVENT = defineInternalEvent({
  name: SUPPORT_TRIAGE, purpose: SUPPORT_TRIAGE,
  labelKey: 'internalEvents.clients.support_triage.label',
  descriptionKey: 'internalEvents.clients.support_triage.description',
  description: 'Assess a Support ticket internally. Submit reproduction, impact, unknowns, recommendation and '
    + 'an acceptance case. Support handles the customer. Engineering requires a separate decision.',
  payloadSchema: SupportDelivery, summarySchema: SupportDelivery,
  scope: { kind: 'comms_endpoint', configKey: 'endpointId' },
  threads: 'per_subject', subjectNoun: 'ticket', subjectWakeLimits: { perHour: 6, perDay: 20 },
  trust: 'untrusted', toolCategories: { projects: 'safe_only' }, allowedTools: ['ticket_read'],
  targetChannel: 'public_project_channel', config: SupportTargetSchema.shape,
  result: SupportAssessment, oneLivePerScope: true,
  skipReasons: { unavailable: 'The ticket or report is no longer available.' },
})
