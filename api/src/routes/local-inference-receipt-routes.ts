import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { LocalInferenceAttemptResultReceiptSchema, LocalInferenceSignedEnvelopeSchema,
  LocalInferenceTerminationSchema } from '@nessie/schemas'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { readPersonalInferenceReceiptStatus } from '../services/personal-inference-receipt-status.js'
import { authenticateLocalInferenceDaemonEnvelope } from '../services/local-inference-daemon-intake.js'
import {
  preflightLocalInferenceResult, recordLocalInferenceResult,
} from '../services/local-inference-attempt-result.js'
import { settleLocalInferenceTermination } from '../services/local-inference-daemon-messages.js'
import type { RouteDeps } from './types.js'

const Result = z.object({ envelope: LocalInferenceSignedEnvelopeSchema,
  receipt: LocalInferenceAttemptResultReceiptSchema }).strict()
const Termination = z.object({ envelope: LocalInferenceSignedEnvelopeSchema,
  termination: LocalInferenceTerminationSchema }).strict()

/** Historical accepted receipts only: no socket renewal, new claim, private read or provider retry. */
export const registerLocalInferenceReceiptRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.post('/api/local-inference/daemon/receipts/status', { config: { public: true } }, async (request, reply) => {
    const parsed = Result.safeParse(request.body)
    const unavailable = () => {
      sendApiError(reply, 404, 'LOCAL_HOST_UNAVAILABLE', 'Original receipt unavailable.')
      return reply
    }
    if (!parsed.success) return unavailable()
    // The typed recovery receipt authenticates only the original result scope. It is never submitted as an outcome.
    const daemon = await authenticateLocalInferenceDaemonEnvelope(deps.prisma, { config: deps.config,
      humanAuthority: deps.humanAuthority,
      encryptionKeyRing: deps.encryptionKeyRing, body: parsed.data.receipt, envelope: parsed.data.envelope,
      purpose: 'result' })
    const authority = daemon?.authorization.personalAuthority
    if (!daemon || authority?.kind !== 'personal_receipt') return unavailable()
    const proof = await deps.prisma.$transaction(tx => readPersonalInferenceReceiptStatus(tx, {
      scope: authority.scope, organizationId: daemon.authorization.host.organizationId,
      stillAuthorized: () => daemon.stillAuthorized(tx),
    }))
    return proof ? reply.send(createApiResponse(proof)) : unavailable()
  })
  for (const purpose of ['result', 'termination'] as const) {
    const path = `/api/local-inference/daemon/receipts/${purpose}`
    app.post(path, { config: { public: true } }, async (request, reply) => {
      const parsed = purpose === 'result' ? Result.safeParse(request.body) : Termination.safeParse(request.body)
      const unavailable = () => {
        sendApiError(reply, 404, 'LOCAL_HOST_UNAVAILABLE', 'Original receipt unavailable.')
        return reply
      }
      if (!parsed.success) return unavailable()
      const body = 'receipt' in parsed.data ? parsed.data.receipt : parsed.data.termination
      const daemon = await authenticateLocalInferenceDaemonEnvelope(deps.prisma, {
        config: deps.config, humanAuthority: deps.humanAuthority, encryptionKeyRing: deps.encryptionKeyRing,
        body, envelope: parsed.data.envelope, purpose,
      })
      const authority = daemon?.authorization.personalAuthority
      if (!daemon || authority?.kind !== 'personal_receipt') return unavailable()
      const accepted = await deps.prisma.$transaction(async tx => {
        if (!await daemon.stillAuthorized(tx)) return false
        if ('result' in body) {
          if (preflightLocalInferenceResult(body)) return false
          return recordLocalInferenceResult(tx, { encryptionKeyRing: deps.encryptionKeyRing,
            hostId: daemon.hostId, personalReceiptScope: authority.scope, receipt: body,
            resourceId: null, stillAuthorized: () => daemon.stillAuthorized(tx) })
        }
        return settleLocalInferenceTermination(tx, {
          hostId: daemon.hostId, personalReceiptScope: authority.scope, termination: body,
        })
      })
      return accepted ? reply.send(createApiResponse({ acknowledged: true })) : unavailable()
    })
  }
}
