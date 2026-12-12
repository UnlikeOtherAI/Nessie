import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import {
  CreateMailboxConnectionBodySchema,
  DiscoverMailboxConnectionBodySchema,
  MailboxDiscoveryResultSchema,
  SetMailboxAgentAccessBodySchema,
  UpdateMailboxConnectionBodySchema,
  type MailboxDiscoveryExistingConnection,
  type MailboxProviderFamily,
} from '@nessie/schemas'
import {
  createMailboxDiscoveryService,
  MailboxDiscoveryAddressError,
} from '@nessie/agent-mail'
import {
  MailboxConnectionError,
  adoptableClientsMailbox,
  adoptClientsMailboxAsPrivate,
  createMailboxConnection,
  deleteMailboxConnection,
  gmailInboxUsable,
  listMailboxConnectionsForUser,
  loadManageableMailboxConnection,
  presentMailboxConnection,
  readEditableMailboxConnection,
  setMailboxAgentAccess,
  verifyMailboxConnection,
  type MailboxActingMember,
} from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { isCommsProviderConnectable } from './comms/oauth-config.js'
import { emitAuditEvent } from '../services/audit.js'
import { editMailboxConnection } from '../services/mailbox-connection-edit.js'
import { mailboxActingMember } from '../services/mailbox-acting-member.js'
import { mailboxDiscoveryTelemetry } from '../services/mailbox-discovery-telemetry.js'
import type { RouteDeps } from './types.js'
import { registerPrivateMailboxTransferRoutes } from './private-mailbox-transfer.js'
import { registerMailboxSharing } from './mailbox-sharing.js'

/**
 * SMTP/IMAP mailbox connections — agent email Model A.
 *
 * Scope decides authorization throughout: a member connects and manages their
 * own mailbox or connects an address in their selected team, and
 * nobody — whatever their role — reaches somebody else's personal mailbox. All
 * five handlers ask the same two service predicates rather than restating the
 * rule, so list, mutate and disconnect cannot drift apart.
 *
 * Nothing here can return the stored password: the presenter joins no
 * credential row, and the only place plaintext exists is the dial chokepoint in
 * the worker and this file's create handler, which seals it and forgets it.
 */

const STATUS_BY_REFUSAL: Record<string, number> = {
  address_taken: 409,
  agent_not_found: 404,
  connection_not_found: 404,
  credential_rejected: 400,
  invalid_certificate: 400,
  invalid_address: 400,
  not_permitted: 403,
  password_required: 400,
  rate_limited: 429,
  server_unavailable: 503,
  team_not_found: 404,
  test_failed: 400,
}

/**
 * A mailbox service refusal in the error envelope; false for anything else.
 * Shared with the one grant write, so a refused mailbox reads the same there.
 */
export const sendMailboxConnectionRefusal = (
  reply: Parameters<typeof sendApiError>[0],
  error: unknown,
): boolean => {
  if (!(error instanceof MailboxConnectionError)) return false
  sendApiError(
    reply,
    STATUS_BY_REFUSAL[error.refusal] ?? 400,
    error.refusal.toUpperCase(),
    error.message,
    undefined,
    // Per-leg, so the form can ask for the one setting still missing. It
    // carries hostnames and ports only — the ones the person supplied or
    // that were derived from their own address domain.
    error.diagnosis,
  )
  return true
}

// The acting member's one spelling lives with the services, so an agent's
// management request reads it without reaching into a route.
export { mailboxActingMember } from '../services/mailbox-acting-member.js'

export const registerMailboxConnectionRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  registerPrivateMailboxTransferRoutes(app, deps)
  registerMailboxSharing(app, deps)
  const { prisma, requireActorContext, requireUserActor, encryptionKeyRing } = deps
  // Classification alone must never promise an OAuth button that this process
  // cannot complete. `isCommsProviderConnectable` is the same question the
  // OAuth start route and `/api/v1/comms/providers` ask, so discovery cannot
  // offer a provider those two would refuse.
  const discovery = createMailboxDiscoveryService({
    capabilities: {
      appleAuthorization: false,
      google: isCommsProviderConnectable('google'),
      jmap: false,
      microsoft: isCommsProviderConnectable('microsoft'),
    },
  })

  const actingMember = mailboxActingMember

  const refuse = (reply: Parameters<typeof sendApiError>[0], error: unknown): unknown => {
    if (sendMailboxConnectionRefusal(reply, error)) return reply
    throw error
  }

  const existingConnectionFor = async (input: {
    actor: MailboxActingMember
    address: string
    organizationId: string
    provider: MailboxProviderFamily
    scope?: 'user' | 'team'
    teamId?: string
  }): Promise<MailboxDiscoveryExistingConnection | undefined> => {
    // Model A personal mailboxes are visible only to the person who installed
    // them; administration role is intentionally irrelevant here.
    const storedAddress = input.address.toLowerCase()
    const own = await prisma.mailboxConnection.findFirst({
      select: { id: true },
      where: {
        address: storedAddress,
        organizationId: input.organizationId,
        ownerUserId: input.actor.userId,
        // A mailbox that needs its password again is still theirs to open and repair in Edit.
        status: { not: 'disabled' },
      },
    })
    if (own) return { id: own.id, kind: 'mailbox_connection', scope: 'user' }

    // Their own address, connected for Clients before Personal existed: offered as their private mailbox,
    // from what is already stored, instead of asking for its password a second time.
    if (input.scope !== 'team') {
      const clients = await adoptableClientsMailbox(prisma, {
        address: storedAddress, organizationId: input.organizationId, teamId: input.actor.teamId,
        userId: input.actor.userId,
      })
      if (clients) return { adoptable: true, id: clients.id, kind: 'mailbox_connection', scope: 'team' }
    }

    // A shared connection is an existence hint only in the selected team.
    // Restricted mail uses its Clients channel; never reveal another person's setup.
    if (
      input.scope === 'team' && input.teamId === input.actor.teamId
      && (input.actor.role === 'admin' || input.actor.role === 'owner')
    ) {
      const shared = await prisma.mailboxConnection.findFirst({
        select: { id: true },
        where: {
          address: storedAddress,
          clientsOnly: false,
          organizationId: input.organizationId,
          teamId: input.teamId,
        },
      })
      if (shared) return { id: shared.id, kind: 'mailbox_connection', scope: 'team' }
    }

    // Provider-native connections are personal by model. Restricting this
    // lookup to the caller and classified provider ensures it cannot become an
    // account-existence oracle for somebody else's connection.
    if (input.provider === 'google' || input.provider === 'microsoft') {
      const comms = await prisma.commsConnection.findFirst({
        select: { disabledCapabilities: true, grantedScopes: true, id: true, status: true },
        where: {
          externalUserId: storedAddress,
          organizationId: input.organizationId,
          ownerUserId: input.actor.userId,
          provider: input.provider,
          status: { not: 'disconnected' },
          teamId: input.actor.teamId,
        },
      })
      // A sign-in whose mail does not work now is not a connected mailbox: one
      // that needs signing in again, or a Google one whose inbox cannot be read
      // (no permission, send only, or switched off here). Answering "already
      // connected" would end the flow that repairs it: the provider's sign-in
      // renews that same account and adds the permission.
      const mailWorks = comms?.status === 'active' && (input.provider !== 'google' || gmailInboxUsable(comms))
      if (comms && mailWorks) return { id: comms.id, kind: 'comms_connection' }
    }
    return undefined
  }

  // ── POST /api/v1/comms/mailbox-connections/discover ───────────────────────────────
  // Address-first discovery is deliberately read-only: it has no credential,
  // creates no row, and leaves an undiscoverable mailbox as a normal manual
  // result rather than surfacing network probe failures to a person.
  app.post('/api/v1/comms/mailbox-connections/discover', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(DiscoverMailboxConnectionBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const result = await discovery(body.email)
      const existingConnection = await existingConnectionFor({
        actor: actingMember(actorContext),
        address: result.email,
        organizationId: actorContext.tenant.organizationId,
        provider: result.provider,
        ...(body.scope ? { scope: body.scope } : {}),
        ...(body.teamId ? { teamId: body.teamId } : {}),
      })
      const discovered = MailboxDiscoveryResultSchema.parse({
        ...result,
        ...(existingConnection ? { existingConnection } : {}),
      })
      // Domain and categories only — see mailbox-discovery-telemetry.ts for why
      // the address itself never reaches the log.
      request.log.info(mailboxDiscoveryTelemetry(discovered), 'mailbox.discovery')
      return reply.send(createApiResponse(discovered))
    } catch (error) {
      if (error instanceof MailboxDiscoveryAddressError) {
        return sendApiError(reply, 400, 'INVALID_EMAIL_ADDRESS', error.message, 'email')
      }
      throw error
    }
  })

  // ── GET /api/v1/comms/mailbox-connections ──────────────────────────────────────────
  app.get('/api/v1/comms/mailbox-connections', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const connections = await listMailboxConnectionsForUser(prisma, {
      actor: actingMember(actorContext),
      organizationId: actorContext.tenant.organizationId,
    })
    return reply.send(createApiResponse({ connections }))
  })

  // ── POST /api/v1/comms/mailbox-connections ─────────────────────────────────────────
  // Connecting tests both legs first, so a typo is a message on the form rather
  // than a mailbox that fails halfway through somebody's task later.
  app.post('/api/v1/comms/mailbox-connections', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const body = parseInput(CreateMailboxConnectionBodySchema, request.body, reply)
    if (!body) return reply

    try {
      const connection = await createMailboxConnection(
        prisma,
        {
          actor: actingMember(actorContext),
          address: body.address,
          ...(body.clientsOnly ? { clientsOnly: true } : {}),
          imapHost: body.imapHost ?? null,
          imapPort: body.imapPort ?? null,
          imapSecurity: body.imapSecurity ?? null,
          label: body.label,
          organizationId: actorContext.tenant.organizationId,
          password: body.password,
          scope: body.scope,
          server: body.server ?? null,
          smtpHost: body.smtpHost ?? null,
          smtpPort: body.smtpPort ?? null,
          smtpSecurity: body.smtpSecurity ?? null,
          teamId: body.teamId ?? null,
          username: body.username ?? null,
        },
        { encryptionSecret: encryptionKeyRing },
      )
      await emitAuditEvent(prisma, {
        action: 'mailbox.connection.created',
        actorContext,
        // The address and the scope; never the username or the password.
        metadata: { address: connection.address, scope: connection.scope },
        outcome: 'success',
        resourceId: connection.id,
        resourceType: 'mailbox_connection',
      })
      return reply.code(201).send(createApiResponse(connection))
    } catch (error) {
      return refuse(reply, error)
    }
  })

  // ── POST /api/v1/comms/mailbox-connections/:id/adopt ───────────────────────────────
  // A member takes the address they connected for Clients only as their private
  // mailbox too. Who holds a mailbox is a person's decision: no program's credential.
  app.post('/api/v1/comms/mailbox-connections/:id/adopt', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    if (actorContext.actionContext.agentCredentialId) {
      sendApiError(reply, 403, 'USER_REQUIRED', 'Take a mailbox as your own in your own session.')
      return reply
    }
    const { id } = routeParams(request.params, 'id')
    try {
      const connection = await adoptClientsMailboxAsPrivate(prisma, {
        actor: actingMember(actorContext), connectionId: id, organizationId: actorContext.tenant.organizationId,
      })
      await emitAuditEvent(prisma, {
        action: 'mailbox.connection.created',
        actorContext,
        metadata: { address: connection.address, adoptedFromClientsMailbox: id, scope: 'user' },
        outcome: 'success',
        resourceId: connection.id,
        resourceType: 'mailbox_connection',
      })
      return reply.code(201).send(createApiResponse(connection))
    } catch (error) {
      return refuse(reply, error)
    }
  })

  // ── GET /api/v1/comms/mailbox-connections/:id ──────────────────────────────────────
  // What the edit form starts from, for the people who may save it: a Clients
  // address is edited by its channel's manager, who has no other read of it.
  app.get('/api/v1/comms/mailbox-connections/:id', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { id } = routeParams(request.params, 'id')
    try {
      return reply.send(createApiResponse(await readEditableMailboxConnection(prisma, {
        actor: actingMember(actorContext), connectionId: id, organizationId: actorContext.tenant.organizationId,
      })))
    } catch (error) {
      return refuse(reply, error)
    }
  })

  // ── PATCH /api/v1/comms/mailbox-connections/:id ────────────────────────────────────
  // Edit in place: a rename is saved as it stands, and anything that changes
  // the sign-in is proved against the mail servers before it is stored.
  app.patch('/api/v1/comms/mailbox-connections/:id', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { id } = routeParams(request.params, 'id')
    const body = parseInput(UpdateMailboxConnectionBodySchema, request.body, reply)
    if (!body) return reply
    try {
      return reply.send(createApiResponse(await editMailboxConnection(
        { encryptionKeyRing, prisma }, actorContext, actingMember(actorContext), id, body,
      )))
    } catch (error) {
      return refuse(reply, error)
    }
  })

  // ── POST /api/v1/comms/mailbox-connections/:id/test ────────────────────────────────
  app.post('/api/v1/comms/mailbox-connections/:id/test', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { id } = routeParams(request.params, 'id')
    try {
      const connection = await loadManageableMailboxConnection(prisma, {
        actor: actingMember(actorContext),
        connectionId: id,
        organizationId: actorContext.tenant.organizationId,
      })
      const result = await verifyMailboxConnection(prisma, connection, {
        sourceActor: actorContext,
        encryptionSecret: encryptionKeyRing,
      })
      return reply.send(createApiResponse(result))
    } catch (error) {
      return refuse(reply, error)
    }
  })

  // ── DELETE /api/v1/comms/mailbox-connections/:id ───────────────────────────────────
  app.delete('/api/v1/comms/mailbox-connections/:id', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { id } = routeParams(request.params, 'id')
    try {
      const connection = await loadManageableMailboxConnection(prisma, {
        actor: actingMember(actorContext),
        connectionId: id,
        organizationId: actorContext.tenant.organizationId,
      })
      await deleteMailboxConnection(prisma, connection)
      await emitAuditEvent(prisma, {
        action: 'mailbox.connection.deleted',
        actorContext,
        metadata: { address: connection.address },
        outcome: 'success',
        resourceId: connection.id,
        resourceType: 'mailbox_connection',
      })
      return reply.code(204).send()
    } catch (error) {
      return refuse(reply, error)
    }
  })

  // ── POST /api/v1/comms/mailbox-connections/:id/agent-access ────────────────────────
  // Which agent may use this mailbox. A per-pair decision, because a tool grant
  // is keyed by tool id and cannot name a mailbox.
  app.post('/api/v1/comms/mailbox-connections/:id/agent-access', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { id } = routeParams(request.params, 'id')
    const body = parseInput(SetMailboxAgentAccessBodySchema, request.body, reply)
    if (!body) return reply

    try {
      const connection = await loadManageableMailboxConnection(prisma, {
        actor: actingMember(actorContext),
        connectionId: id,
        organizationId: actorContext.tenant.organizationId,
      })
      await setMailboxAgentAccess(prisma, {
        actorContext, teamId: selectedTeamIdOf(actorContext.tenant),
        agentId: body.agentId,
        allowed: body.allowed,
        connectionId: connection.id,
        grantedByUserId: actorContext.actor.actorId,
        organizationId: actorContext.tenant.organizationId,
      })
      await emitAuditEvent(prisma, {
        action: body.allowed ? 'mailbox.access.granted' : 'mailbox.access.revoked',
        actorContext,
        metadata: { agentId: body.agentId },
        outcome: 'success',
        resourceId: connection.id,
        resourceType: 'mailbox_connection',
      })
      const updated = await prisma.mailboxConnection.findUniqueOrThrow({
        include: { agentAccess: { select: { agentId: true } } },
        where: { id: connection.id },
      })
      return reply.send(createApiResponse(presentMailboxConnection(updated)))
    } catch (error) {
      return refuse(reply, error)
    }
  })
}
