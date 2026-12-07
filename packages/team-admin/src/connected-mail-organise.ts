import type { PrismaClient } from '@prisma/client'
import {
  listNormalizedMailboxFolders,
  MailboxOrganiseError,
  organiseMailboxThreads,
} from '@nessie/agent-mail'
import {
  GmailApiError,
  GmailOrganiseError,
  listGmailFolders,
  organiseGmailThreads,
} from '@nessie/comms-google'
import { listMicrosoftFolders, organiseMicrosoftThreads } from '@nessie/comms-microsoft'
import {
  ConnectedMailFolderSchema,
  type ConnectedMailFolder,
  type ConnectedMailOrganiseInput,
  type ConnectedMailOrganiseResponse,
  type ConnectedMailSource,
} from '@nessie/schemas'

import { markCommsConnectionNeedsReauthorization } from './comms-credential-coordinator.js'
import {
  commonFailure,
  ConnectedMailError,
  externalReadFor,
  gmailCredential,
  gmailFetch,
  mailboxForActor,
  microsoftClient,
  microsoftCredential,
  microsoftFailure,
  type Actor,
  type ConnectedMailDeps,
} from './connected-mail-core.js'
import { markMailboxNeedsReauthorization } from './mailbox-connection-access.js'
import {
  mailboxDialOptions,
  mailboxEndpointsFor,
  MailboxCredentialMissingError,
} from './mailbox-connection-endpoints.js'
import { mailboxConnectionTestFailure } from './mailbox-connections.js'
import { isPrivateMailboxOwnershipCurrent } from './private-mailbox-transfer.js'

type Account = { source: ConnectedMailSource; accountId: string }

/** The IMAP writes run inside the ownership row lock, so it outlives Prisma's five second default. */
const ORGANISE_LOCK_TIMEOUT_MS = 60_000

const gmailFailure = async (
  prisma: PrismaClient,
  connectionId: string,
  error: unknown,
  deps: ConnectedMailDeps,
): Promise<ConnectedMailError> => {
  const common = commonFailure(error, deps)
  if (common) return common
  if (error instanceof GmailOrganiseError) return new ConnectedMailError('CAPABILITY_UNSUPPORTED')
  if (error instanceof GmailApiError && error.status === 401) {
    await markCommsConnectionNeedsReauthorization(prisma, connectionId)
    return new ConnectedMailError('NEEDS_REAUTHORIZATION')
  }
  if (error instanceof GmailApiError && error.scopeMissing) return new ConnectedMailError('CAPABILITY_UNSUPPORTED')
  if (error instanceof GmailApiError && error.status === 404) return new ConnectedMailError('NOT_FOUND')
  return new ConnectedMailError('PROVIDER_FAILED')
}

const mailboxFailure = async (
  prisma: PrismaClient,
  connection: Awaited<ReturnType<typeof mailboxForActor>>,
  error: unknown,
  deps: ConnectedMailDeps,
): Promise<ConnectedMailError> => {
  const common = commonFailure(error, deps)
  if (common) return common
  if (error instanceof MailboxOrganiseError) {
    // A stale folder epoch asks for a refresh; a missing thread or folder does not.
    if (error.code === 'STALE') return new ConnectedMailError('STALE_CURSOR')
    if (error.code === 'UNSUPPORTED') return new ConnectedMailError('CAPABILITY_UNSUPPORTED')
    if (error.code === 'INVALID') return new ConnectedMailError('UNSUPPORTED_FILTER')
    return new ConnectedMailError('NOT_FOUND')
  }
  if (error instanceof MailboxCredentialMissingError
    || mailboxConnectionTestFailure(error) === 'credential_rejected') {
    await markMailboxNeedsReauthorization(prisma, connection.id, connection)
    return new ConnectedMailError('NEEDS_REAUTHORIZATION')
  }
  return new ConnectedMailError('PROVIDER_FAILED')
}

export const listConnectedMailFolders = async (
  prisma: PrismaClient,
  actor: Actor,
  input: Account,
  deps: ConnectedMailDeps,
): Promise<ConnectedMailFolder[]> => {
  externalReadFor(deps)
  const validated = (folders: unknown) => ConnectedMailFolderSchema.array().parse(folders)
  if (input.source === 'gmail') {
    const credential = await gmailCredential(prisma, actor, input.accountId, deps)
    try {
      const folders = await listGmailFolders(gmailFetch(deps), credential.credential.accessToken)
      await gmailCredential(prisma, actor, input.accountId, deps)
      return validated(folders)
    } catch (error) {
      throw await gmailFailure(prisma, credential.id, error, deps)
    }
  }
  if (input.source === 'microsoft') {
    const credential = await microsoftCredential(prisma, actor, input.accountId, deps)
    try {
      const folders = await listMicrosoftFolders(microsoftClient(deps), credential.credential.accessToken)
      await microsoftCredential(prisma, actor, input.accountId, deps)
      return validated(folders)
    } catch (error) {
      throw await microsoftFailure(prisma, credential.id, error, deps)
    }
  }
  const connection = await mailboxForActor(prisma, actor, input.accountId, deps.authorizeSharedMailboxRead)
  try {
    const folders = await listNormalizedMailboxFolders(
      await mailboxEndpointsFor(prisma, connection, deps.encryptionSecret),
      mailboxDialOptions(deps.threadTokenSecret),
    )
    if (!await isPrivateMailboxOwnershipCurrent(prisma, connection)) throw new ConnectedMailError('NOT_FOUND')
    return validated(folders)
  } catch (error) {
    throw await mailboxFailure(prisma, connection, error, deps)
  }
}

export type ConnectedMailOrganiseResult = ConnectedMailOrganiseResponse & {
  /** Gmail has no batch across threads: the ones it refused are named, the rest are done. */
  failedThreadIds?: string[]
}

export const organiseConnectedMailThreads = async (
  prisma: PrismaClient,
  actor: Actor,
  input: Account & ConnectedMailOrganiseInput,
  deps: ConnectedMailDeps,
): Promise<ConnectedMailOrganiseResult> => {
  externalReadFor(deps)
  const { source, accountId, ...change } = input
  if (change.action === 'move' && !change.targetFolder) throw new ConnectedMailError('UNSUPPORTED_FILTER')
  if (source === 'gmail') {
    const credential = await gmailCredential(prisma, actor, accountId, deps, 'gmail.modify')
    try {
      const result = await organiseGmailThreads(gmailFetch(deps), credential.credential.accessToken, change)
      return {
        updatedCount: result.updatedCount,
        threadIds: result.threadIds,
        ...(result.failedThreadIds.length ? { failedThreadIds: result.failedThreadIds } : {}),
      }
    } catch (error) {
      throw await gmailFailure(prisma, credential.id, error, deps)
    }
  }
  if (source === 'microsoft') {
    const credential = await microsoftCredential(prisma, actor, accountId, deps, 'mail.write')
    try {
      return await organiseMicrosoftThreads(microsoftClient(deps), credential.credential.accessToken, change)
    } catch (error) {
      throw await microsoftFailure(prisma, credential.id, error, deps)
    }
  }
  const connection = await mailboxForActor(prisma, actor, accountId, deps.authorizeSharedMailboxRead)
  try {
    const result = await organiseMailboxThreads(
      await mailboxEndpointsFor(prisma, connection, deps.encryptionSecret),
      { accountId, ...change },
      mailboxDialOptions(deps.threadTokenSecret),
      (mutate) => prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${connection.id}::uuid FOR UPDATE`
        const current = await mailboxForActor(tx as unknown as PrismaClient, actor, accountId,
          deps.authorizeSharedMailboxRead)
        if (current.ownershipRevision !== connection.ownershipRevision
          || current.ownerUserId !== connection.ownerUserId
          || current.teamId !== connection.teamId) throw new ConnectedMailError('NOT_FOUND')
        await mutate()
      }, { timeout: ORGANISE_LOCK_TIMEOUT_MS }),
    )
    return { updatedCount: result.updatedCount, threadIds: result.threadIds }
  } catch (error) {
    throw await mailboxFailure(prisma, connection, error, deps)
  }
}
