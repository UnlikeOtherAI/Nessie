import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { verifySnsMessage, type CertificateFetch, type SnsVerificationFailure } from '@nessie/agent-mail'
import { safeFetch } from '@nessie/runtime'
import { MessageTemplateVariantResponseSchema, OutreachWhatsAppSubmitSchema } from '@nessie/schemas'
import { OutreachError } from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import type { RequestWithRawBody } from '../../lib/server-context.js'
import { resolveCommsConversationScope } from '../../services/comms/conversation-query.js'
import type { WhatsAppTemplateRuntime } from '../../services/comms/whatsapp-templates/client.js'
import { applyWhatsAppTemplateEvent, pollWhatsAppTemplates } from '../../services/comms/whatsapp-templates/standing.js'
import { whatsAppTemplateEvents } from '../../services/comms/whatsapp-templates/status.js'
import { submitWhatsAppVariant } from '../../services/comms/whatsapp-templates/submit.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import type { RouteDeps } from '../types.js'

/**
 * WhatsApp template approval (docs/standards/outreach.md → "WhatsApp
 * approval"): Submit for approval, the provider's status events, and the poll
 * that asks about every variant still waiting. The provider is the injected
 * `runtime`; without one the submit route says WhatsApp is not set up and the
 * events route refuses, so nothing is accepted into a void.
 */

const SubmitParams = z.object({ id: z.string().uuid(), variantId: z.string().uuid() }).strict()

export const WHATSAPP_EVENTS_PATH = '/api/comms/outreach/whatsapp/events'
const MAX_EVENT_BYTES = 256 * 1024
/** The poll's own timer; each variant is asked about at most every ten minutes (`WHATSAPP_POLL_INTERVAL_MS`). */
const POLL_TICK_MS = 60_000

const readRawBody = (request: FastifyRequest): string => {
  const raw = (request as RequestWithRawBody).rawBody
  if (raw) return raw.toString('utf8')
  return typeof request.body === 'string' ? request.body : JSON.stringify(request.body ?? {})
}

/** Topic mismatches, bad signatures and stale envelopes are all "not ours", answered alike. */
const statusForFailure = (reason: SnsVerificationFailure): number =>
  reason === 'malformed' || reason === 'unsupported_type' || reason === 'unsupported_signature_version' ? 400
    : reason === 'certificate_fetch_failed' ? 502 : 403

const fetchCertificate = async (url: string) => {
  const response = await safeFetch(url, { method: 'GET' })
  return { ok: response.ok, text: () => response.text() }
}

const fail = (reply: FastifyReply, error: unknown): FastifyReply => {
  if (error instanceof OutreachError) {
    return sendApiError(reply, error.status, error.code, error.message, undefined, error.details)
  }
  throw error
}

export const registerOutreachWhatsAppTemplateRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  runtime: WhatsAppTemplateRuntime | null,
  /** Tests turn the poll's timer off and answer for Amazon's signing certificate. */
  options: { poll?: boolean; fetchCertificate?: CertificateFetch } = {},
): void => {
  const { prisma } = deps
  // Bounded by the SNS check itself (a handful of Amazon certificates), and per process, never shared state.
  const certificateCache = new Map<string, string>()

  app.post('/api/comms/outreach/templates/:id/variants/:variantId/submit', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(SubmitParams, request.params, reply, 'params')
    const body = params && parseInput(OutreachWhatsAppSubmitSchema, request.body, reply)
    if (!params || !body) return reply
    const team = await resolveCommsConversationScope(prisma, actor)
    const teamId = team?.teamIds[0]
    if (!team || !teamId) return sendApiError(reply, 404, 'OUTREACH_TEMPLATE_NOT_FOUND', 'Template not found')
    if (!runtime) {
      return sendApiError(reply, 503, 'OUTREACH_WHATSAPP_UNAVAILABLE', 'WhatsApp is not set up on this deployment')
    }
    try {
      const variant = await submitWhatsAppVariant(prisma, runtime.client,
        { actorContext: actor, organizationId: team.organizationId, teamId, userId: team.actorUserId }, actor,
        { category: body.category, endpointId: body.endpointId, templateId: params.id, variantId: params.variantId })
      return createApiResponse(MessageTemplateVariantResponseSchema.parse({ variant }))
    } catch (error) { return fail(reply, error) }
  })

  app.post(WHATSAPP_EVENTS_PATH, { config: { public: true } }, async (request, reply) => {
    if (!runtime) return sendApiError(reply, 503, 'OUTREACH_WHATSAPP_UNAVAILABLE', 'WhatsApp is not set up')
    const rawBody = readRawBody(request)
    if (Buffer.byteLength(rawBody, 'utf8') > MAX_EVENT_BYTES) {
      return sendApiError(reply, 413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds the maximum allowed size.')
    }
    const verified = await verifySnsMessage({ certificateCache, expectedTopicArn: runtime.topicArn,
      fetchCertificate: options.fetchCertificate ?? fetchCertificate, rawBody })
    if (!verified.ok) {
      request.log.warn({ reason: verified.reason }, 'whatsapp template events: SNS verification failed')
      return reply.code(statusForFailure(verified.reason)).send({ error: verified.reason })
    }
    if (verified.envelope.Type === 'SubscriptionConfirmation') {
      try {
        await runtime.client.confirmSubscription(verified.envelope.Token as string)
        return reply.code(200).send({ ok: true })
      } catch {
        request.log.error('whatsapp template events: SNS subscription confirmation failed')
        return sendApiError(reply, 502, 'SUBSCRIPTION_CONFIRMATION_FAILED', 'Could not confirm the subscription.')
      }
    }
    // A failure answers non-2xx so SNS delivers again; applying an event twice moves nothing twice.
    for (const event of whatsAppTemplateEvents(verified.envelope.Message)) {
      await applyWhatsAppTemplateEvent(prisma, event)
    }
    return reply.code(200).send({ ok: true })
  })

  if (!runtime || options.poll === false) return
  let running = false
  const timer = setInterval(() => {
    if (running) return
    running = true
    void pollWhatsAppTemplates(prisma, runtime.client)
      .then((result) => {
        if (result.failed > 0) app.log.warn({ failed: result.failed }, 'WhatsApp template poll: some reads failed')
      })
      .catch(() => app.log.warn('WhatsApp template poll could not complete.'))
      .finally(() => { running = false })
  }, POLL_TICK_MS)
  timer.unref()
  app.addHook('onClose', async () => { clearInterval(timer) })
}
