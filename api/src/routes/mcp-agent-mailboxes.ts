import type { FastifyInstance, FastifyReply } from 'fastify'
import type { AgentAccessScope } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { MAIL_ACCESS_SCOPES } from '../mcp/scopes.js'
import { listCredentialMailboxesForOwner } from '../services/mcp-agent/mailbox-grants.js'
import {
  listSelectableMailboxes,
  MailboxSelectionError,
  MAX_MAILBOX_SELECTIONS,
  verifyMailboxSelections,
  type StagedMailboxSelection,
} from '../services/mcp-agent/mailbox-selection.js'
import type { RouteDeps } from './types.js'

/**
 * The person's side of choosing which live mailboxes a program may read.
 *
 * Both routes are the signed-in person's own: the picker lists their readable
 * sources in the team they are standing in, and a program's detail lists the
 * mailboxes it holds there. Neither is reachable with a program's credential,
 * which could otherwise mint itself the proofs that widen its own access
 * (docs/plans/2026-11-23-mailbox-mcp.md).
 */

/** The proofs a decision carries, exactly as `GET /api/v1/integrations/mcp/agent-access/mailboxes` issued them. */
export const MailboxSelectionsSchema = z.array(z.string().min(1).max(2000)).max(MAX_MAILBOX_SELECTIONS).default([])

const noStore = (reply: FastifyReply): void => {
  reply.header('Cache-Control', 'private, no-store')
}

const personOnly = (actorContext: AuthorizedActionContext, reply: FastifyReply): boolean => {
  if (actorContext.actor.actorType === 'user' && !actorContext.actionContext.agentCredentialId) return true
  sendApiError(reply, 403, 'USER_REQUIRED', 'Choose mailboxes in your own Nessie session.')
  return false
}

/**
 * Verify the mailbox selections on an approval, for the team this session is
 * in. Sends the refusal itself and returns null. Selections need `mail_read`
 * to be both requested and approved; a refusal never carries selections.
 */
export const resolveMailboxSelections = async (
  deps: Pick<RouteDeps, 'authSecret' | 'prisma'>,
  actorContext: AuthorizedActionContext,
  input: {
    approve: boolean
    approvedScopes: readonly AgentAccessScope[]
    requestedScopes: readonly AgentAccessScope[]
    tokens: readonly string[]
  },
  reply: FastifyReply,
): Promise<StagedMailboxSelection[] | null> => {
  if (!input.approve || input.tokens.length === 0) return []
  if (!MAIL_ACCESS_SCOPES.some(
    (scope) => input.approvedScopes.includes(scope) && input.requestedScopes.includes(scope),
  )) {
    sendApiError(reply, 400, 'MAILBOX_SCOPE_REQUIRED',
      'Selecting mailboxes needs a mail permission. Tick one, or clear the mailboxes.')
    return null
  }
  if (!personOnly(actorContext, reply)) return null
  try {
    return await verifyMailboxSelections(deps.prisma, actorContext, input.tokens, deps.authSecret)
  } catch (error) {
    if (!(error instanceof MailboxSelectionError)) throw error
    sendApiError(reply, 409, error.code, error.message)
    return null
  }
}

export const registerMcpAgentMailboxRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps

  app.get('/api/v1/integrations/mcp/agent-access/mailboxes', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !personOnly(actorContext, reply)) return reply
    noStore(reply)
    return createApiResponse(await listSelectableMailboxes(prisma, actorContext, deps.authSecret))
  })

  app.get('/api/v1/integrations/mcp/agent-access/credentials/:credentialId/mailboxes', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !personOnly(actorContext, reply)) return reply
    const params = parseInput(z.object({ credentialId: z.string().uuid() }), request.params, reply, 'params')
    if (!params) return reply
    noStore(reply)
    const mailboxes = await listCredentialMailboxesForOwner(prisma, actorContext, params.credentialId)
    // Another person's program, an administrator's included, reads as absent.
    if (!mailboxes) return sendApiError(reply, 404, 'NOT_FOUND', 'That program is not one of yours.')
    return createApiResponse(mailboxes)
  })
}
