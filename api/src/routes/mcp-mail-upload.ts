import { createHash } from 'node:crypto'
import { canUseTeamSection, countRateLimitHit, pruneRateLimitWindows, rateLimitKeyHash } from '@nessie/db'
import { MESSAGE_UPLOAD_MAX_BYTES } from '@nessie/schemas'
import { readMemberSupervision } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'

import { newsletterScope } from '../mcp/clients-runtime.js'
import { clientsUploadReceipt } from '../mcp/tools/clients-email-media.js'
import { createDocumentUpload } from '../mcp/tools/document-files.js'
import type { KnowledgeAccess } from '../services/knowledge-reader.js'
import { checkPolicy } from '../services/policy.js'
import { lifetime, openMailUpload, uploadPath, type MailUpload } from '../mcp/mail-upload.js'
import type { AgentGrantDeps } from '../services/mcp-agent/agent-connection-grant.js'
import { authorizeAgentCredentialState, readAgentCredentialState } from '../services/mcp-agent/agent-credential.js'
import { admitAgentTeam, agentConnectionTeams } from '../services/mcp-agent/agent-teams.js'
import { admitStandingTeam, standingPathTeam } from '../services/mcp-agent/standing-teams.js'
import { MessageUploadError, storeMessageUpload } from '../services/message-upload.js'
import type { RouteDeps } from './types.js'
import { sendFileServiceError } from './uploads.js'

const uploadActor = async (deps: RouteDeps, authority: AgentGrantDeps, ticket: MailUpload) => {
  const { prisma } = deps
  const state = await readAgentCredentialState(prisma, { id: ticket.credentialId })
  const current = await authorizeAgentCredentialState(prisma, state, deps.authorizeUoa, authority)
  const scope = ticket.destination?.kind === 'documents' ? 'documents_write'
    : ticket.destination ? 'clients_write' : 'mail_write'
  if (!current.ok || !current.scopes.includes(scope) || current.credential.userId !== ticket.userId) return null
  const { credential, actorContext: base } = current
  if (credential.allTeams) {
    for (const team of await standingPathTeam(prisma, credential, authority, ticket.directoryTeamId)) {
      const actor = await admitStandingTeam(deps, authority, base, team)
      if (actor?.tenant.teamId === ticket.teamId) return actor
    }
    return null
  }
  const team = (await agentConnectionTeams(prisma, credential, false)).find(row => row.teamId === ticket.teamId)
  if (!team) return null
  const admitted = await admitAgentTeam(prisma, { base, team }, deps.authorizeUoa, authority)
  return admitted.ok ? admitted.actorContext : null
}

const bucket = 'mcp.mail.upload'
export const registerMailUpload = (app: FastifyInstance, deps: RouteDeps, authority: AgentGrantDeps,
  knowledge: KnowledgeAccess | null) => {
  app.register(async scope => {
    scope.addContentTypeParser('application/octet-stream',
      { parseAs: 'buffer', bodyLimit: MESSAGE_UPLOAD_MAX_BYTES }, (_request, body, done) => done(null, body))
    scope.put<{ Body: Buffer }>(uploadPath, {
      config: { public: true },
      bodyLimit: MESSAGE_UPLOAD_MAX_BYTES,
      async onRequest(request, reply) {
        reply.header('Cache-Control', 'no-store')
        const token = request.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1]
        const ticket = token && openMailUpload(deps.authSecret, token)
        if (!ticket) return reply.code(401).send({ code: 'INVALID_OR_EXPIRED_UPLOAD' })
        if (request.headers['content-type'] !== 'application/octet-stream') {
          return reply.code(415).send({ code: 'EXPECTED_OCTET_STREAM' })
        }
        if (Number(request.headers['content-length']) !== ticket.sizeBytes) {
          return reply.code(400).send({ code: 'UPLOAD_SIZE_MISMATCH' })
        }
        // Every replica counts the same sealed issue window, even across a clock boundary.
        const hit = await countRateLimitHit(deps.prisma, {
          bucket, keyHash: rateLimitKeyHash(bucket, ticket.nonce), nowMs: ticket.issued,
          rule: { max: 1, windowMs: lifetime },
        })
        if (hit.count !== 1) return reply.code(409).send({ code: 'UPLOAD_ALREADY_USED' })
        await pruneRateLimitWindows(deps.prisma, { bucket, olderThanMs: 3 * lifetime })
      },
    }, async (request, reply) => {
      const startedAt = Date.now()
      const ticket = openMailUpload(deps.authSecret, request.headers.authorization!.slice(7))
      if (!ticket) return reply.code(401).send({ code: 'INVALID_OR_EXPIRED_UPLOAD' })
      const bytes = request.body
      if (!Buffer.isBuffer(bytes) || bytes.length !== ticket.sizeBytes
        || (ticket.sha256 && createHash('sha256').update(bytes).digest('hex') !== ticket.sha256.toLowerCase())) {
        return reply.code(422).send({ code: 'UPLOAD_CONTENT_MISMATCH' })
      }
      const actor = await uploadActor(deps, authority, ticket)
      const { organizationId, userId, teamId } = ticket
      if (!actor || actor.tenant.organizationId !== organizationId || actor.tenant.teamId !== teamId
        || actor.actor.actorId !== userId
        || (ticket.destination?.kind !== 'documents' && !await canUseTeamSection(deps.prisma, actor, 'comms'))
        || (ticket.destination?.kind === 'clients' && !await newsletterScope(deps.prisma, actor))
        || await readMemberSupervision(deps.prisma, { organizationId, userId, teamId })
        || (app.checkBillingAccess && !await app.checkBillingAccess(actor, request.log))) {
        return reply.code(403).send({ code: 'UPLOAD_ACCESS_DENIED' })
      }
      try {
        if (ticket.destination?.kind === 'documents') {
          const result = await createDocumentUpload({
            actorContext: actor, prisma: deps.prisma, knowledge, fileService: deps.fileService, checkPolicy,
            auditRequest: { ipAddress: request.ip, userAgent: request.headers['user-agent'] },
          }, { ...ticket.destination, filename: ticket.filename, mime: ticket.contentType }, bytes)
          return reply.code('error' in result ? 422 : 201).send(result)
        }
        const file = await storeMessageUpload(deps, actor, {
          bytes, filename: ticket.filename, mime: ticket.contentType,
          source: ticket.destination ? 'mcp.clients.file_upload' : 'mcp.mail.upload', startedAt,
        })
        if (ticket.destination) return reply.code(201).send(await clientsUploadReceipt(file, bytes))
        return reply.code(201).send({
          attachmentId: file.id, filename: file.filename, contentType: file.mime, sizeBytes: Number(file.sizeBytes),
        })
      } catch (error) {
        if (error instanceof MessageUploadError) return reply.code(422).send({ code: error.code, error: error.message })
        if (sendFileServiceError(reply, error)) return reply
        throw error
      }
    })
  })
}
