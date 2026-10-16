import { Prisma } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { listLiveTeamPeopleWithNames, type LiveTeamPeoplePrisma } from './live-team-people.js'
import type { UoaRosterDeps } from './uoa-org-roster.js'

/**
 * The shape a message row is read in, wherever a message row is written.
 *
 * It lived in `api/src/services/message-read-model.ts` while the API was the
 * only process that authored messages. It is here because the worker authors
 * them too — the DeepSignal insight digest moved out of the request path
 * (docs/standards/horizontal-scaling/overview.md § 3), and a second `include` literal in
 * the worker would be the drifted copy AGENTS.md → "Reuse the surface" names.
 * The API still re-exports it from `message-read-model.ts`, which remains the
 * bottom of its messaging stack.
 */

// The author id is a stable product reference. Bound identity/profile fields
// are hydrated from the current UOA roster after the message query.
export const messageInclude = {
  reactions: true,
  user: {
    select: {
      id: true,
    },
  },
  // Disclosure basis: zero rows means unrestricted, which is the common case.
  // Loaded with the message so the list can withhold content the caller is not
  // entitled to without a second round trip.
  basisScopes: { select: { scopeType: true, scopeId: true } },
  // Consent lineage is server-only. The reader needs both author and source
  // channel to prove a grant did not omit another private source.
  disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
} satisfies Prisma.MessageInclude

export type MessageWithReactions = Prisma.MessageGetPayload<{
  include: typeof messageInclude
}>

export type MessageAuthorProfile = {
  id: string
  displayName: string | null
  email: string | null
  avatarUrl?: string | null
  avatarAttachmentId?: string | null
}

export type MessageWithLiveAuthor<T extends { user: { id: string } | null }> =
  Omit<T, 'user'> & { user: MessageAuthorProfile | null }

/** Hydrate author profiles from the exact current team, never a bound User copy. */
export const hydrateMessageAuthors = async <T extends { user: { id: string } | null }>(
  prisma: LiveTeamPeoplePrisma,
  messages: readonly T[],
  input: { organizationId: string; teamId: string; userId?: string; uoaIdentity?: UoaSessionIdentity },
  deps: UoaRosterDeps = {},
): Promise<Array<MessageWithLiveAuthor<T>>> => {
  if (messages.length === 0) return []
  const authors = await listLiveTeamPeopleWithNames(prisma, input, deps)
  const byUserId = new Map(authors.map((author) => [author.userId, author]))
  return messages.map((message) => {
    if (!message.user) return { ...message, user: null }
    const author = byUserId.get(message.user.id)
    return {
      ...message,
      user: author ? {
        id: author.userId,
        displayName: author.displayName,
        email: author.email,
        avatarUrl: author.avatarImageUrl,
        ...(author.avatarAttachmentId ? { avatarAttachmentId: author.avatarAttachmentId } : {}),
      } : {
        id: message.user.id,
        displayName: null,
        email: null,
      },
    }
  }) as Array<MessageWithLiveAuthor<T>>
}
