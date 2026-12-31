import {
  listConnectedMailThreads, readConnectedMailConversation, requireDeliverableRecipients, signaturePersonName,
} from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { RouteDeps } from '../routes/types.js'
import { listGrantedMailboxes, listPersonMailboxes, type GrantedMailbox } from '../services/mcp-agent/mailbox-grants.js'
import type { MailboxReach } from '../services/mcp-agent/mailbox-selection.js'
import { createRateLimiter } from '../services/rate-limit.js'
import { teamUrlFor } from './team-url.js'
import { MailReadBusy } from './mail-results.js'
import { withinMailDeadline } from './mail-deadline.js'
import {
  createMailRuntimeActions,
  type McpMailComposePayload,
  type McpMailRuntimeActions,
  type McpMailSendInput,
  type McpMailUploadInput,
} from './mail-runtime-actions.js'

export type {
  GrantedMailbox, McpMailComposePayload, McpMailRuntimeActions, McpMailSendInput, McpMailUploadInput,
}
type MailReadMetric = {
  operation: 'list' | 'search' | 'read' | 'write' | 'delete' | 'send'
  outcome: 'returned' | 'refused' | 'limited'
  durationMs: number
}

/** Shared across HTTP requests on this API replica. Release capacity only after the operation settles. */
export const createMailRuntime = (deps: RouteDeps, observe: (metric: MailReadMetric) => void) => {
  const limiter = deps.rateLimiter ?? createRateLimiter(deps.prisma)
  const active = new Set<string>()
  const occupy = <T>(mailbox: GrantedMailbox, signal: AbortSignal, work: (signal: AbortSignal) => Promise<T>) => {
    const key = mailbox.source + '/' + mailbox.accountId
    return withinMailDeadline(signal, async () => {
      if (active.size >= 16 || active.has(key)) throw new MailReadBusy()
      active.add(key)
      try {
        return await work(signal)
      } finally {
        // An uncancellable operation still occupies its slot until it actually settles.
        active.delete(key)
      }
    })
  }
  return (context: AuthorizedActionContext, inheritMailboxAccess: boolean,
    reverify: (clientsSend?: boolean) => Promise<{
      actorContext: AuthorizedActionContext; inheritanceEnabled: boolean
    } | null>,
    disconnected: AbortSignal,
    /** The person's own widgets read every mailbox the person can open (`McpToolContext.holderId`). */
    holderId?: string) => {
    const { organizationId, teamId } = context.tenant
    const credentialId = holderId ?? context.actionContext.agentCredentialId
    if (!credentialId || !teamId || context.actor.actorType !== 'user') return undefined
    const mailboxesOf = (current: AuthorizedActionContext, inherit: boolean, reach?: MailboxReach) => holderId
      ? listPersonMailboxes(deps.prisma, current, holderId, reach)
      : listGrantedMailboxes(deps.prisma, current, inherit, reach)
    const actor = { organizationId, teamId, userId: context.actor.actorId,
      uoaTeamRoles: context.actionContext.uoaTeamRoles }
    const readDeps = (signal: AbortSignal) => ({
      encryptionSecret: deps.encryptionKeyRing,
      recipientDomainDns: deps.recipientDomainDns,
      threadTokenSecret: deps.authSecret,
      externalMailRead: { signal, allowFolders: true },
      signaturePersonName: signaturePersonName(deps.prisma, context, deps.personDisplays),
    })
    const resolveUrl = teamUrlFor(deps, context)
    const actions = createMailRuntimeActions(deps, context, actor, readDeps, resolveUrl)
    const deadline = AbortSignal.any([disconnected, AbortSignal.timeout(36_000)])
    // Leave time to recheck admission and release successful groups after a slow search.
    const providerDeadline = AbortSignal.any([deadline, AbortSignal.timeout(30_000)])
    return {
      secret: deps.authSecret, credentialId, teamId, userId: actor.userId, signal: deadline,
      observe,
      async allowed() {
        const hit = await limiter.check('mcp.mail.read', { max: 60, windowMs: 60_000 }, credentialId)
        return !hit.limited && hit.count > 0
      },
      async writeAllowed() {
        const hit = await limiter.check('mcp.mail.write', { max: 40, windowMs: 60_000 }, credentialId)
        return !hit.limited && hit.count > 0
      },
      async sendAllowed() {
        const hit = await limiter.check('mcp.mail.send', { max: 20, windowMs: 60_000 }, credentialId)
        return !hit.limited && hit.count > 0
      },
      grants: (reach?: MailboxReach) => mailboxesOf(context, inheritMailboxAccess, reach),
      threadUrl: resolveUrl,
      requireDeliverable: (mailbox: GrantedMailbox, mail: Parameters<typeof requireDeliverableRecipients>[1]) =>
        requireDeliverableRecipients(deps, mail, mailbox.address),
      channelFor: (mailbox: GrantedMailbox) => deps.prisma.commsEndpoint.findFirst({
        where: { organizationId, teamId, provider: 'email', mailboxConnectionId: mailbox.accountId },
        select: { id: true, status: true, syncHealthCode: true },
      }),
      async releaseGrants(clientsSend?: boolean, reach?: MailboxReach) {
        deadline.throwIfAborted()
        const current = await reverify(clientsSend)
        return current ? mailboxesOf(current.actorContext, current.inheritanceEnabled, reach) : null
      },
      run: <T>(mailbox: GrantedMailbox, work: (signal: AbortSignal) => Promise<T>) =>
        occupy(mailbox, AbortSignal.any([providerDeadline, AbortSignal.timeout(18_000)]), work),
      page: (
        account: GrantedMailbox,
        input: Omit<Parameters<typeof listConnectedMailThreads>[2], 'accountId' | 'source'>,
        signal: AbortSignal,
      ) => listConnectedMailThreads(deps.prisma, actor,
        { ...input, source: account.source, accountId: account.accountId }, readDeps(signal)),
      thread: (account: GrantedMailbox, input: { folder?: string; threadId: string }, signal: AbortSignal) =>
        readConnectedMailConversation(deps.prisma, actor,
          { ...input, source: account.source, accountId: account.accountId }, readDeps(signal)),
      folders: actions.folders,
      attachment: actions.attachment,
      actions,
    }
  }
}

type FullMcpMailRuntime = NonNullable<ReturnType<ReturnType<typeof createMailRuntime>>>
type OptionalMailKeys = 'channelFor' | 'requireDeliverable' | 'writeAllowed' | 'sendAllowed' | 'folders' | 'attachment' | 'actions'
export type McpMailRuntime =
  Omit<FullMcpMailRuntime, OptionalMailKeys> & Partial<Pick<FullMcpMailRuntime, OptionalMailKeys>>
