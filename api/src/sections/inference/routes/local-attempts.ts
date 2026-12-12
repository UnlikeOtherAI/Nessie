import crypto from 'node:crypto'

import type { FastifyInstance, FastifyReply } from 'fastify'
import {
  claimLocalInferenceAttemptAdmission,
  openLocalInferenceAttempt,
  sealLocalInferenceAttempt,
} from '@nessie/runtime'
import {
  assertLocalInferenceSerializedSize,
  LOCAL_INFERENCE_MAX_FRAME_BYTES,
  LOCAL_INFERENCE_MAX_RESULT_BYTES,
  LOCAL_INFERENCE_MAX_UNACKNOWLEDGED_FRAME_BYTES,
} from '@nessie/schemas'

import {
  createApiResponse,
  parseRequest,
  sendAck,
  sendApiError,
} from '../../../platform/http.js'
import {
  LocalInferenceAttemptControlRequestSchema,
  LocalInferenceAttemptFrameRequestSchema,
  LocalInferenceAttemptPollRequestSchema,
  LocalInferenceAttemptResultRequestSchema,
} from '../contracts/local-inference.js'
import type { InferenceSectionDeps } from '../deps.js'
import { controlLocalInferenceAttempt } from '../services/local-inference-attempt-control.js'
import { authenticateLocalInferenceDaemonEnvelope } from '../services/local-inference-daemon-intake.js'

export type LocalInferenceAttemptRouteDeps = Pick<
  InferenceSectionDeps,
  'encryptionKeyRing' | 'prisma'
>

const unavailable = (reply: FastifyReply) => {
  sendApiError(reply, 404, 'LOCAL_HOST_UNAVAILABLE', 'Local host unavailable.')
  return reply
}

/**
 * Local-inference daemon attempt transport routes, mounted under `/api/v1/inference`.
 */
export const registerLocalInferenceAttemptRoutes = (
  app: FastifyInstance,
  deps: LocalInferenceAttemptRouteDeps,
): void => {
  const { prisma } = deps

  app.post(
    '/local/daemon/attempts/poll',
    { config: { public: true, rateLimitBucket: 'executorDaemonSessionIp' } },
    async (request, reply) => {
      const parsed = parseRequest({ body: LocalInferenceAttemptPollRequestSchema }, request, reply)
      if (!parsed) return reply
      const { body } = parsed

      const daemon = await authenticateLocalInferenceDaemonEnvelope(prisma, {
        body: body.poll,
        envelope: body.envelope,
        purpose: 'poll',
      })
      if (!daemon) return unavailable(reply)

      const now = new Date()
      const attempt = await prisma.$transaction(async (tx) => {
        if (!(await daemon.stillAuthorized(tx))) return null
        const previous = await tx.localInferenceAttempt.findUnique({
          where: { pollRequestId: body.poll.requestId },
        })
        if (previous) {
          if (
            previous.hostId !== daemon.hostId
            || !previous.encryptedRequest
            || !previous.resourceAdmissionId
          ) {
            return null
          }
          const admission = await tx.inferenceResourceAdmission.findUnique({
            where: { id: previous.resourceAdmissionId },
          })
          if (!admission || admission.attemptId !== previous.id || admission.state !== 'running') {
            return null
          }
          const active = await tx.localInferenceHost.findFirst({
            where: { id: daemon.hostId, pausedAt: null, revokedAt: null },
            select: { id: true },
          })
          const resource = await tx.localInferenceResource.findUnique({
            where: { id: admission.resourceId },
          })
          return {
            admission: {
              admissionId: admission.id,
              fence: admission.fence,
              resourceId: admission.resourceId,
            },
            dispatchFence: active && resource && !resource.pausedAt && !resource.healthReason
              ? previous.dispatchFence
              : null,
            request: openLocalInferenceAttempt<Record<string, unknown>>(
              deps.encryptionKeyRing,
              previous.encryptedRequest,
            ),
          }
        }
        const active = await tx.localInferenceHost.findFirst({
          where: { id: daemon.hostId, pausedAt: null, revokedAt: null },
          select: { id: true, inferenceResourceId: true },
        })
        if (!active?.inferenceResourceId) return null
        await tx.localInferenceAttempt.updateMany({
          where: {
            deadlineAt: { lte: now },
            hostId: daemon.hostId,
            state: { in: ['queued', 'leased', 'accepted'] },
          },
          data: { failureReason: 'deadline_exceeded', state: 'expired', terminalAt: now },
        })
        const candidates = await tx.localInferenceAttempt.findMany({
          where: {
            deadlineAt: { gt: now },
            hostId: daemon.hostId,
            OR: [{ state: 'queued' }, { leaseExpiresAt: { lt: now }, state: 'leased' }],
          },
          orderBy: { createdAt: 'asc' },
          select: {
            dispatchFence: true,
            encryptedRequest: true,
            id: true,
            resourceAdmissionId: true,
            runId: true,
          },
          take: 100,
        })
        for (const candidate of candidates) {
          if (!candidate.encryptedRequest || candidate.resourceAdmissionId) continue
          const admission = await claimLocalInferenceAttemptAdmission(tx, {
            attemptId: candidate.id,
            resourceId: active.inferenceResourceId,
            runId: candidate.runId,
          })
          if (admission.kind !== 'admitted') continue
          const leased = await tx.localInferenceAttempt.updateMany({
            where: {
              id: candidate.id,
              OR: [{ state: 'queued' }, { leaseExpiresAt: { lt: now }, state: 'leased' }],
            },
            data: {
              leaseExpiresAt: new Date(now.getTime() + 60_000),
              pollRequestId: body.poll.requestId,
              state: 'leased',
            },
          })
          if (leased.count !== 1) {
            throw new Error('Inference attempt changed while its resource was locked.')
          }
          return {
            admission: admission.admission,
            dispatchFence: candidate.dispatchFence,
            request: openLocalInferenceAttempt<Record<string, unknown>>(
              deps.encryptionKeyRing,
              candidate.encryptedRequest,
            ),
          }
        }
        return null
      })
      return createApiResponse({
        admission: attempt?.admission ?? null,
        attempt: attempt?.request ?? null,
        dispatchFence: attempt?.dispatchFence ?? null,
      })
    },
  )

  app.post('/local/daemon/attempts/control', { config: { public: true } }, async (request, reply) => {
    const parsed = parseRequest({ body: LocalInferenceAttemptControlRequestSchema }, request, reply)
    if (!parsed) return reply
    const { body } = parsed

    const daemon = await authenticateLocalInferenceDaemonEnvelope(prisma, {
      body: body.control,
      envelope: body.envelope,
      purpose: 'control',
    })
    if (!daemon) return unavailable(reply)

    const state = await prisma.$transaction((tx) => controlLocalInferenceAttempt({
      attemptId: body.control.attemptId,
      dispatchFence: body.control.dispatchFence,
      hostId: daemon.hostId,
      now: new Date(),
      stillAuthorized: () => daemon.stillAuthorized(tx),
      tx,
    }))
    return createApiResponse({ state })
  })

  app.post(
    '/local/daemon/attempts/frame',
    { config: { public: true, rateLimitBucket: 'executorDaemonSessionIp' } },
    async (request, reply) => {
      const parsed = parseRequest({ body: LocalInferenceAttemptFrameRequestSchema }, request, reply)
      if (!parsed) return reply
      const { body } = parsed

      const daemon = await authenticateLocalInferenceDaemonEnvelope(prisma, {
        body: body.frame,
        envelope: body.envelope,
        purpose: 'frames',
      })
      if (!daemon) return unavailable(reply)

      const data = Buffer.from(body.frame.data, 'base64url')
      if (data.byteLength > LOCAL_INFERENCE_MAX_FRAME_BYTES) {
        sendApiError(reply, 400, 'LOCAL_FRAME_TOO_LARGE', 'Local inference frame exceeds its limit.')
        return reply
      }
      const digest = crypto.createHash('sha256').update(data).digest('hex')
      const recorded = await prisma.$transaction(async (tx) => {
        if (!(await daemon.stillAuthorized(tx))) return 'fenced' as const
        const attempt = await tx.localInferenceAttempt.findFirst({
          where: { id: body.frame.attemptId, hostId: daemon.hostId, state: { in: ['leased', 'accepted'] } },
          select: { dispatchFence: true, id: true },
        })
        if (!attempt || attempt.dispatchFence !== body.frame.dispatchFence) return 'fenced' as const
        const frames = await tx.localInferenceFrame.findMany({
          where: { acknowledgedAt: null, attemptId: attempt.id, dispatchFence: attempt.dispatchFence },
          select: { encryptedData: true },
          take: 9,
        })
        const total = frames.reduce((sum, frame) => sum + frame.encryptedData.byteLength, 0)
        if (frames.length >= 8 || total + data.byteLength > LOCAL_INFERENCE_MAX_UNACKNOWLEDGED_FRAME_BYTES) {
          return 'overflow' as const
        }
        try {
          await tx.localInferenceFrame.create({
            data: {
              attemptId: attempt.id,
              digest,
              dispatchFence: attempt.dispatchFence,
              encryptedData: Uint8Array.from(
                sealLocalInferenceAttempt(deps.encryptionKeyRing, { data: body.frame.data }),
              ),
              sequence: body.frame.sequence,
            },
          })
        } catch {
          const duplicate = await tx.localInferenceFrame.findFirst({
            where: {
              attemptId: attempt.id,
              dispatchFence: attempt.dispatchFence,
              sequence: body.frame.sequence,
            },
            select: { digest: true },
          })
          return duplicate?.digest === digest ? 'duplicate' as const : 'fenced' as const
        }
        return 'recorded' as const
      })
      if (recorded === 'overflow') {
        sendApiError(reply, 409, 'LOCAL_FRAME_OVERFLOW', 'Local inference frame credit is exhausted.')
        return reply
      }
      if (recorded === 'fenced') {
        sendApiError(reply, 409, 'LOCAL_ATTEMPT_FENCED', 'Local inference attempt is no longer current.')
        return reply
      }
      return sendAck(reply)
    },
  )

  app.post(
    '/local/daemon/attempts/result',
    { config: { public: true, rateLimitBucket: 'executorDaemonSessionIp' } },
    async (request, reply) => {
      const parsed = parseRequest({ body: LocalInferenceAttemptResultRequestSchema }, request, reply)
      if (!parsed) return reply
      const { body } = parsed

      const daemon = await authenticateLocalInferenceDaemonEnvelope(prisma, {
        body: body.receipt,
        envelope: body.envelope,
        purpose: 'result',
      })
      if (!daemon) return unavailable(reply)
      if (body.receipt.result.remoteHost !== null || body.receipt.result.remoteModel !== null) {
        sendApiError(reply, 409, 'LOCAL_MODEL_REMOTE', 'Remote Ollama output is not accepted.')
        return reply
      }
      try {
        assertLocalInferenceSerializedSize(body.receipt.result, LOCAL_INFERENCE_MAX_RESULT_BYTES)
      } catch {
        sendApiError(reply, 400, 'LOCAL_RESULT_TOO_LARGE', 'Local inference result exceeds its limit.')
        return reply
      }
      const digest = crypto
        .createHash('sha256')
        .update(JSON.stringify(body.receipt.result))
        .digest('hex')
      const completed = await prisma.$transaction(async (tx) => {
        if (!(await daemon.stillAuthorized(tx))) return false
        const attempt = await tx.localInferenceAttempt.findFirst({
          where: { id: body.receipt.attemptId, hostId: daemon.hostId },
          select: {
            deadlineAt: true,
            dispatchFence: true,
            modelDigest: true,
            resultDigest: true,
            state: true,
          },
        })
        if (!attempt || attempt.dispatchFence !== body.receipt.dispatchFence) return false
        if (attempt.state === 'completed') return attempt.resultDigest === digest
        const expired = attempt.deadlineAt <= new Date()
        if (expired || attempt.modelDigest !== body.receipt.result.modelDigest) {
          await tx.localInferenceAttempt.updateMany({
            where: { id: body.receipt.attemptId, state: { in: ['queued', 'leased', 'accepted'] } },
            data: {
              failureReason: expired ? 'deadline_exceeded' : 'model_digest_mismatch',
              state: expired ? 'expired' : 'failed',
              terminalAt: new Date(),
            },
          })
          return false
        }
        const updated = await tx.localInferenceAttempt.updateMany({
          where: {
            deadlineAt: { gt: new Date() },
            dispatchFence: attempt.dispatchFence,
            id: body.receipt.attemptId,
            state: { in: ['leased', 'accepted'] },
          },
          data: {
            encryptedResult: Uint8Array.from(
              sealLocalInferenceAttempt(deps.encryptionKeyRing, body.receipt.result),
            ),
            resultDigest: digest,
            state: 'completed',
            terminalAt: new Date(),
          },
        })
        return updated.count === 1
      })
      if (!completed) {
        sendApiError(reply, 409, 'LOCAL_ATTEMPT_FENCED', 'Local inference attempt is no longer current.')
        return reply
      }
      return sendAck(reply)
    },
  )
}
