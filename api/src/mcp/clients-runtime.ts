import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FileService, ModelClient } from '@nessie/runtime'
import {
  CommsMailboxReplyError,
  CustomerProviderError,
  NewsletterError,
  type CommsSmsRuntime,
} from '@nessie/team-admin'

import type { CommsMetaRuntime } from '../routes/comms/meta-runtime.js'
import type { RouteDeps } from '../routes/types.js'
import { deepCrmConnectionFor } from '../routes/comms/customer-read.js'
import { CommsConversationChangeError } from '../services/comms/conversation-changes.js'
import { resolveCommsConversationScope } from '../services/comms/conversation-query.js'
import { createContactServiceDeps, type ContactServiceDeps } from '../services/comms/contacts/deps.js'
import { ContactActionError } from '../services/comms/contacts/errors.js'
import type { CommsStagesReader } from '../services/comms/overview-lifecycle.js'
import { CommsReplyFailure } from '../services/comms/reply.js'
import { CommsSmsSendFailure } from '../services/comms/sms-send.js'

/**
 * What the Clients tools are built with: the same contact, stage, send and
 * model dependencies the Clients routes are, made once per process by the
 * composition root.
 *
 * One difference, deliberately: a program is never a human agent to Meta.
 * Meta's HUMAN_AGENT tag stretches a Facebook or Instagram reply window to
 * seven days for a person answering by hand; a program answering for a person
 * keeps the standard 24 hours, as Nessie's own agents do
 * (docs/standards/clients-meta-channels.md).
 */
export type McpClientsRuntime = {
  contacts: ContactServiceDeps
  modelClient: ModelClient | null
  send: {
    encryptionSecret: RouteDeps['encryptionKeyRing']
    fileService: FileService
    meta: { client: CommsMetaRuntime['client']; humanAgentTag: false } | null
    sms: CommsSmsRuntime | null
    threadTokenSecret: string
  }
  stages: CommsStagesReader
}

export const createMcpClientsRuntime = (
  deps: RouteDeps,
  input: { meta: CommsMetaRuntime | null; sms: CommsSmsRuntime | null; stages: CommsStagesReader },
): McpClientsRuntime => ({
  contacts: createContactServiceDeps({
    prisma: deps.prisma,
    encryptionKeyRing: deps.encryptionKeyRing,
    deepCrm: deepCrmConnectionFor(deps),
    embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
  }),
  modelClient: deps.sharedModelClient ?? null,
  send: {
    encryptionSecret: deps.encryptionKeyRing,
    fileService: deps.fileService,
    meta: input.meta ? { client: input.meta.client, humanAgentTag: false } : null,
    sms: input.sms,
    threadTokenSecret: deps.authSecret,
  },
  stages: input.stages,
})

export const CLIENTS_UNAVAILABLE = {
  code: 'CLIENTS_UNAVAILABLE',
  error: 'Clients is not available on this server.',
}

export const NOT_IN_CLIENTS = {
  code: 'NOT_IN_CLIENTS',
  error: 'This account is not a member of this team’s Clients, so there is nothing to show here.',
}

/** The team's Clients scope for this person, or null when they are not a live member of it. */
export const clientsScope = (prisma: PrismaClient, actor: AuthorizedActionContext) =>
  resolveCommsConversationScope(prisma, actor)

/** The newsletter's scope, as the newsletter routes read it: the selected team. */
export const newsletterScope = async (prisma: PrismaClient, actor: AuthorizedActionContext) => {
  const scope = await clientsScope(prisma, actor)
  const teamId = scope?.teamIds[0]
  return scope && teamId ? { organizationId: scope.organizationId, teamId, userId: scope.actorUserId } : null
}

/**
 * A Clients refusal as a tool result: the code and words the inbox would
 * show, never an internal error string. Anything else is rethrown and
 * reported by the server as a logged failure.
 */
export const clientsRefusal = (error: unknown): { code: string; error: string } => {
  if (
    error instanceof CommsReplyFailure
    || error instanceof CommsConversationChangeError
    || error instanceof ContactActionError
    || error instanceof NewsletterError
    || error instanceof CommsMailboxReplyError
    || error instanceof CommsSmsSendFailure
  ) return { code: error.code, error: error.message }
  if (error instanceof CustomerProviderError) return { code: `CRM_${error.code}`, error: error.message }
  throw error
}

/** Run a Clients call, answering a named refusal as a result. */
export const clientsCall = async <T>(work: () => Promise<T>): Promise<T | { code: string; error: string }> => {
  try {
    return await work()
  } catch (error) {
    return clientsRefusal(error)
  }
}
