import { requireAdmittedTeamScope, TeamScopeError } from '@nessie/db'
import { freshTeamAuthority, readCurrentTeamDirectory, type UoaOrgRequestDeps } from '@nessie/runtime'
import type { MessageWithReactions } from '@nessie/team-admin'

import type { ThreadMessageRecord } from '../contracts/messaging.js'

export type MessageAuthor = NonNullable<ThreadMessageRecord['author']>

/** Profiles are an ephemeral projection of the original reader's current Team directory. */
export const readMessageAuthors = async (
  messages: readonly MessageWithReactions[],
  directoryDependencies: UoaOrgRequestDeps = {},
): Promise<Map<string, MessageAuthor>> => {
  const original = requireAdmittedTeamScope()
  if (messages.some((message) => message.organizationId !== original.organizationId
    || message.teamId !== original.teamId)) throw new TeamScopeError('The message source changed Teams.')
  const userIds = new Set(messages.flatMap((message) => message.userId ? [message.userId] : []))
  if (userIds.size === 0) return new Map()
  const recheckOriginal = async () => {
    const current = (await freshTeamAuthority()).scope
    if (current.organizationId !== original.organizationId || current.teamId !== original.teamId
      || current.authorityKind !== original.authorityKind || current.authorityRef !== original.authorityRef
      || current.authorityFence !== original.authorityFence || current.principalId !== original.principalId
      || current.subjectVersion !== original.subjectVersion
      || current.externalOrganizationId !== original.externalOrganizationId
      || current.externalTeamId !== original.externalTeamId) {
      throw new TeamScopeError('The original message reader changed.')
    }
  }
  await recheckOriginal()
  const directory = await readCurrentTeamDirectory(directoryDependencies)
  await recheckOriginal()
  return new Map(directory.filter((person) => userIds.has(person.userId)).map((person) =>
    [person.userId, { id: person.userId, displayName: person.displayName }]))
}
