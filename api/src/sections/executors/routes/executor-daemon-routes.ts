import { notifyExecutorStatus } from './executor-status-events.js'
import {
  claimExecutorConnection,
  pollAuthorizedExecutorCommand,
  recordAuthorizedExecutorCommandAttachment,
  recordAuthorizedExecutorCommandReceipt,
  recordExecutorDaemonChallenge,
  releaseUnreferencedExecutorCommandAttachments,
  reportExecutorHeartbeat,
  submitExecutorDescriptor,
  submitExecutorEnrollment,
} from '@nessie/executor-manage'
import { EXECUTOR_RESULT_IMAGE_MAX_BASE64_LENGTH } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'

import {
  ExecutorDaemonChallengeBodySchema,
  ExecutorDaemonChallengeSchema,
  ExecutorDaemonClaimBodySchema,
  ExecutorDaemonCommandAttachmentBodySchema,
  ExecutorDaemonCommandAttachmentSchema,
  ExecutorDaemonConnectionSchema,
  ExecutorDaemonDescriptorBodySchema,
  ExecutorDaemonDescriptorSchema,
  ExecutorDaemonCommandPollBodySchema,
  ExecutorDaemonCommandPollSchema,
  ExecutorDaemonCommandReceiptBodySchema,
  ExecutorDaemonHeartbeatBodySchema,
  ExecutorDaemonHeartbeatSchema,
  PendingExecutorEnrollmentSchema,
  SubmitExecutorEnrollmentBodySchema,
} from '../contracts/executors.js'
import { createApiResponse, parseInput, sendApiError } from '../../../platform/http.js'
import { enqueueAttachmentThumbnail } from '../../../routes/uploads.js'
import type { ExecutorsSectionDeps } from '../deps.js'
import { issueExecutorDaemonChallenge, verifyExecutorDaemonChallenge } from '../services/executor-daemon-auth.js'
import { sendExecutorError } from './executor-route-errors.js'
import { notifyExecutorLeaseChanges } from './executor-leases.js'

// The signed description, ids, epoch and signature beside the base64: well
// under this, which leaves no room for a second image.
const ATTACHMENT_ENVELOPE_BYTES = 16 * 1024

/** Public daemon handoff routes, isolated from browser-side executor management. */
export const registerExecutorDaemonRoutes = (
  app: FastifyInstance,
  deps: ExecutorsSectionDeps,
): void => {
  const { prisma } = deps
  app.post(
    '/daemon/challenge',
    { config: { public: true, rateLimitBucket: 'executorDaemonIp' } },
    async (request, reply) => {
      // Rate limiting is declared on this route (`executorDaemonIp`) and
      // mirrored in `auth-rate-limit.ts`.
      const body = parseInput(ExecutorDaemonChallengeBodySchema, request.body, reply)
      if (!body) return reply
      const challenge = issueExecutorDaemonChallenge(body.executorId, deps.authSecret)
      await recordExecutorDaemonChallenge(prisma, {
        challenge: challenge.challenge,
        executorId: body.executorId,
        expiresAt: new Date(challenge.expiresAt),
      })
      return createApiResponse(ExecutorDaemonChallengeSchema.parse(challenge))
    },
  )

  app.post(
    '/daemon/claim',
    { config: { public: true, rateLimitBucket: 'executorDaemonSessionIp' } },
    async (request, reply) => {
      const body = parseInput(ExecutorDaemonClaimBodySchema, request.body, reply)
      if (!body) return reply
      if (!verifyExecutorDaemonChallenge(body.challenge, body.executorId, deps.authSecret)) {
        sendApiError(reply, 401, 'EXECUTOR_DAEMON_CHALLENGE_INVALID', 'Executor challenge is invalid.')
        return reply
      }
      try {
        const connection = await claimExecutorConnection(prisma, body)
        await notifyExecutorStatus(deps, request.log, body.executorId)
        return createApiResponse(ExecutorDaemonConnectionSchema.parse(connection))
      } catch (error) {
        if (sendExecutorError(reply, error)) return reply
        throw error
      }
    },
  )

  app.post(
    '/daemon/heartbeat',
    { config: { public: true, rateLimitBucket: 'executorDaemonSessionIp' } },
    async (request, reply) => {
      const body = parseInput(ExecutorDaemonHeartbeatBodySchema, request.body, reply)
      if (!body) return reply
      try {
        // The connection, and the coding sessions the daemon must close.
        const heartbeat = await reportExecutorHeartbeat(prisma, body)
        await notifyExecutorStatus(deps, request.log, body.executorId)
        return createApiResponse(ExecutorDaemonHeartbeatSchema.parse(heartbeat))
      } catch (error) {
        if (sendExecutorError(reply, error)) return reply
        throw error
      }
    },
  )

  app.post(
    '/daemon/descriptor',
    { config: { public: true, rateLimitBucket: 'executorDaemonSessionIp' } },
    async (request, reply) => {
      const body = parseInput(ExecutorDaemonDescriptorBodySchema, request.body, reply)
      if (!body) return reply
      try {
        const { endedLeases = [], ...result } = await submitExecutorDescriptor(prisma, body)
        await notifyExecutorLeaseChanges(deps, request.log, endedLeases)
        await notifyExecutorStatus(deps, request.log, body.executorId)
        return createApiResponse(ExecutorDaemonDescriptorSchema.parse(result))
      } catch (error) {
        if (sendExecutorError(reply, error)) return reply
        throw error
      }
    },
  )

  app.post(
    '/daemon/commands/poll',
    { config: { public: true, rateLimitBucket: 'executorDaemonSessionIp' } },
    async (request, reply) => {
      const body = parseInput(ExecutorDaemonCommandPollBodySchema, request.body, reply)
      if (!body) return reply
      try {
        const command = await pollAuthorizedExecutorCommand(prisma, deps.encryptionKeyRing, body)
        return createApiResponse(ExecutorDaemonCommandPollSchema.parse({ command }))
      } catch (error) {
        if (sendExecutorError(reply, error)) return reply
        throw error
      }
    },
  )

  app.post(
    '/daemon/commands/receipt',
    { config: { public: true, rateLimitBucket: 'executorDaemonSessionIp' } },
    async (request, reply) => {
      const body = parseInput(ExecutorDaemonCommandReceiptBodySchema, request.body, reply)
      if (!body) return reply
      try {
        await recordAuthorizedExecutorCommandReceipt(prisma, deps.encryptionKeyRing, body)
        // The images the accepted result does not name were never delivered
        // (docs/executor-protocol/command-attachments.md). A failure here
        // fails the receipt, and the daemon's retry of the same receipt is
        // taken as recorded and frees them then.
        if (body.receipt.state === 'result_acknowledged') {
          await releaseUnreferencedExecutorCommandAttachments(
            prisma, deps.fileService, body.receipt.commandId, body.result,
          )
        }
        return createApiResponse({ recorded: true })
      } catch (error) {
        if (sendExecutorError(reply, error)) return reply
        throw error
      }
    },
  )

  // One image a local program returned, uploaded before its command's receipt
  // (docs/executor-protocol/command-attachments.md). The only daemon route
  // that carries bytes, so the only one past the global 1 MiB body limit: the
  // largest image's padded base64 plus its small signed envelope.
  app.post(
    '/daemon/commands/attachment',
    {
      bodyLimit: EXECUTOR_RESULT_IMAGE_MAX_BASE64_LENGTH + ATTACHMENT_ENVELOPE_BYTES,
      config: { public: true, rateLimitBucket: 'executorAttachmentIp' },
    },
    async (request, reply) => {
      const body = parseInput(ExecutorDaemonCommandAttachmentBodySchema, request.body, reply)
      if (!body) return reply
      try {
        const stored = await recordAuthorizedExecutorCommandAttachment(prisma, {
          encryptionSecret: deps.encryptionKeyRing,
          fileService: deps.fileService,
        }, body)
        if (stored) await enqueueAttachmentThumbnail(prisma, stored)
        return createApiResponse(ExecutorDaemonCommandAttachmentSchema.parse({ recorded: true }))
      } catch (error) {
        if (sendExecutorError(reply, error)) return reply
        throw error
      }
    },
  )

  app.post(
    '/enrollments/submit',
    { config: { public: true, rateLimitBucket: 'executorDaemonSessionIp' } },
    async (request, reply) => {
      const body = parseInput(SubmitExecutorEnrollmentBodySchema, request.body, reply)
      if (!body) return reply
      try {
        const pending = await submitExecutorEnrollment(prisma, body)
        return createApiResponse(PendingExecutorEnrollmentSchema.parse(pending))
      } catch (error) {
        if (sendExecutorError(reply, error)) return reply
        throw error
      }
    },
  )
}
