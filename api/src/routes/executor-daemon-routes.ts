import { notifyExecutorStatus } from './executor-status-events.js'
import {
  claimExecutorConnection,
  checkExecutorSessionAuthority,
  pollAuthorizedExecutorControl,
  recordAuthorizedExecutorCommandAttachment,
  recordAuthorizedExecutorCommandReceipt,
  recordExecutorDaemonChallenge,
  releaseUnreferencedExecutorCommandAttachments,
  reportExecutorHeartbeat,
  submitExecutorDescriptor,
  submitExecutorEnrollment,
  verifyExecutorTeamEntries,
} from '@nessie/executor-manage'
import { EXECUTOR_RESULT_IMAGE_MAX_BASE64_LENGTH, ExecutorSessionAuthorityCheckSchema,
  ExecutorSessionAuthorityCheckedSchema } from '@nessie/schemas'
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
  ExecutorDaemonTeamsBodySchema,
  ExecutorDaemonTeamsSchema,
  PendingExecutorEnrollmentSchema,
  SubmitExecutorEnrollmentBodySchema,
} from '../contracts/executors.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { resolveExecutorTeamNames } from '../services/executor-team-names.js'
import { issueExecutorDaemonChallenge, verifyExecutorDaemonChallenge } from '../services/executor-daemon-auth.js'
import { sendExecutorError, sendTeamNamesUnavailable } from './executor-route-errors.js'
import type { RouteDeps } from './types.js'
import { notifyExecutorLeaseChanges } from './executor-leases.js'
import { enqueueAttachmentThumbnail } from '@nessie/team-admin'
import { registerExecutorDaemonSocketRoute } from './executor-daemon-socket-route.js'
import { registerT3SessionBrokerIntake } from '../services/t3-session-broker.js'

// The signed description, ids, epoch and signature beside the base64: well
// under this, which leaves no room for a second image.
const ATTACHMENT_ENVELOPE_BYTES = 16 * 1024

/** Public daemon handoff routes, isolated from browser-side executor management. */
export const registerExecutorDaemonRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma } = deps
  registerExecutorDaemonSocketRoute(app, deps)
  app.post('/api/executor-daemon/session-authority', { config: { public: true } }, async (request, reply) => {
    const input = parseInput(ExecutorSessionAuthorityCheckSchema, request.body, reply)
    if (!input) return reply
    try {
      const checked = await checkExecutorSessionAuthority(prisma, deps.encryptionKeyRing, input, deps.humanAuthority)
      return createApiResponse(ExecutorSessionAuthorityCheckedSchema.parse(checked))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
  registerT3SessionBrokerIntake(app, deps)
  app.post(
    '/api/executor-daemon/challenge',
    { config: { public: true } },
    async (request, reply) => {
      // Rate limiting is the global hook's: `/api/executor-daemon/challenge`
      // is paired with `executorDaemonIp` in `POST_ROUTE_BUCKETS`, and the
      // signed routes after it with `executorDaemonSessionIp`, so every daemon
      // route pairs in one table.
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
    '/api/executor-daemon/claim',
    { config: { public: true } },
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
    '/api/executor-daemon/heartbeat',
    { config: { public: true } },
    async (request, reply) => {
      const body = parseInput(ExecutorDaemonHeartbeatBodySchema, request.body, reply)
      if (!body) return reply
      try {
        // The connection, and the coding sessions the daemon must close.
        const heartbeat = await reportExecutorHeartbeat(prisma, body, new Date(), deps.encryptionKeyRing)
        await notifyExecutorStatus(deps, request.log, body.executorId)
        // Version 1 understands scan completeness. Version 2 also understands original start claims.
        const scanVersion = request.headers['x-nessie-coding-scan']
        return createApiResponse(ExecutorDaemonHeartbeatSchema.parse({ ...heartbeat,
          ...(scanVersion === '1' || scanVersion === '2' ? { codingScanProof: true } : {}),
        }))
      } catch (error) {
        if (sendExecutorError(reply, error)) return reply
        throw error
      }
    },
  )

  // Team names for the computer's own app, no person and nothing stored
  // (docs/executor-protocol/team-names.md). Each entry is proved by its own
  // executor's key; the ones that do not verify are left out of the answer.
  app.post(
    '/api/executor-daemon/teams',
    { config: { public: true } },
    async (request, reply) => {
      const body = parseInput(ExecutorDaemonTeamsBodySchema, request.body, reply)
      if (!body) return reply
      try {
        const executors = await verifyExecutorTeamEntries(prisma, body)
        const names = await resolveExecutorTeamNames(prisma, executors)
        return createApiResponse(ExecutorDaemonTeamsSchema.parse({
          teams: executors.flatMap((executor) => {
            const named = names.get(executor.id)
            return named ? [{
              executorId: executor.id, organizationName: named.organization.name, teamName: named.team?.name ?? null,
            }] : []
          }),
        }))
      } catch (error) {
        if (sendTeamNamesUnavailable(reply, error)) return reply
        throw error
      }
    },
  )

  app.post(
    '/api/executor-daemon/descriptor',
    { config: { public: true } },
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
    '/api/executor-daemon/commands/poll',
    { config: { public: true } },
    async (request, reply) => {
      const body = parseInput(ExecutorDaemonCommandPollBodySchema, request.body, reply)
      if (!body) return reply
      try {
        const control = await pollAuthorizedExecutorControl(prisma, deps.encryptionKeyRing, body, new Date(),
          { humanAuthority: deps.humanAuthority })
        return createApiResponse(ExecutorDaemonCommandPollSchema.parse(control))
      } catch (error) {
        if (sendExecutorError(reply, error)) return reply
        throw error
      }
    },
  )

  app.post(
    '/api/executor-daemon/commands/receipt',
    { config: { public: true } },
    async (request, reply) => {
      const body = parseInput(ExecutorDaemonCommandReceiptBodySchema, request.body, reply)
      if (!body) return reply
      try {
        await recordAuthorizedExecutorCommandReceipt(prisma, deps.encryptionKeyRing, body, new Date(),
          { humanAuthority: deps.humanAuthority })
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
    '/api/executor-daemon/commands/attachment',
    {
      bodyLimit: EXECUTOR_RESULT_IMAGE_MAX_BASE64_LENGTH + ATTACHMENT_ENVELOPE_BYTES,
      config: { public: true },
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
    '/api/executor-enrollments/submit',
    { config: { public: true } },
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
