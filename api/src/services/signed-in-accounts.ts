import type { PrismaClient } from '@prisma/client'
import {
  AuthProviderResponseTypeSchema,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  parseUserId,
  type SignedInAccount,
  type TeamInterface,
} from '@nessie/schemas'

import { readCurrentUoaSelfProfile } from './uoa-self-profile.js'
import type { PresentedRefreshCookie } from '../lib/refresh-cookie.js'
import type { UoaDirectoryRefreshDeps } from './uoa-directory-refresh.js'
import {
  isRefreshSignInEnded,
  loadSignedInScope,
  readLiveRefreshSession,
} from './signed-in-scope.js'

export type SignedInAccountsRead = {
  accounts: SignedInAccount[]
  /** Named slots whose sign-in is over for good, for the route to forget. */
  endedSlots: string[]
}

type PresentedRead =
  | { account: SignedInAccount; kind: 'live' }
  | { kind: 'ended'; slot: string }
  | { kind: 'skipped' }

const readPresented = async (
  prisma: PrismaClient,
  cookie: PresentedRefreshCookie,
  now: Date,
  uoaDirectoryRefreshDeps: UoaDirectoryRefreshDeps,
  here: TeamInterface | null,
): Promise<PresentedRead> => {
  const record = await readLiveRefreshSession(prisma, cookie.rawToken, now)
  if (!record) {
    // Only a named slot is ever forgotten, and only once its whole family has
    // ended; the original cookie is shared with clients that send no slot.
    return cookie.slot !== null && await isRefreshSignInEnded(prisma, cookie.rawToken, now)
      ? { kind: 'ended', slot: cookie.slot }
      : { kind: 'skipped' }
  }
  const [scope, user] = await Promise.all([
    loadSignedInScope(prisma, record, uoaDirectoryRefreshDeps),
    record.providerType === 'uoa' ? null : prisma.user.findUnique({
      where: { id: record.userId },
      select: { avatarUrl: true, displayName: true, email: true, id: true },
    }),
  ])
  const providerType = AuthProviderResponseTypeSchema.safeParse(record.providerType)
  if (!scope || (!user && scope.kind === 'local') || !providerType.success) return { kind: 'skipped' }
  // A sign-in of the other app is not signed in at this address: not listed, and not forgotten either.
  if (here !== null && scope.app !== here) return { kind: 'skipped' }
  const profile = scope.kind === 'uoa' ? await readCurrentUoaSelfProfile(scope.identity, uoaDirectoryRefreshDeps)
    : { email: user?.email ?? null, displayName: user?.displayName ?? null, avatarUrl: user?.avatarUrl ?? undefined }
  return {
    account: {
      slot: cookie.slot,
      user: {
        id: parseUserId(record.userId),
        ...profile,
      },
      auth: { providerId: record.providerId, providerType: providerType.data },
      context: {
        organizationId: parseOrganizationId(scope.context.organizationId),
        projectId: parseProjectId(scope.context.projectId),
        teamId: parseTeamId(scope.context.teamId),
      },
      ...(scope.kind === 'uoa'
        ? (scope.uoaTeams ? { uoaTeams: scope.uoaTeams } : {})
        : { memberships: scope.memberships }),
    },
    kind: 'live',
  }
}

/**
 * The accounts this browser is signed into (`GET /api/auth/accounts`), read
 * from the refresh cookies it presented without consuming any of them — a
 * rotation here would race the app's own refresh of the same family.
 *
 * Nothing is looked up by anything but the presented tokens, so the list is
 * exactly what the browser could already switch to on its own; the profile is
 * the same mirror `GET /api/auth/me` renders, and nothing is persisted.
 */
export const readSignedInAccounts = async (
  prisma: PrismaClient,
  presented: readonly PresentedRefreshCookie[],
  deps: {
    now?: Date
    uoaDirectoryRefreshDeps?: UoaDirectoryRefreshDeps
    /** The app of the address asking (`appOfRequest`); only its sign-ins are listed. `null`: every one. */
    here?: TeamInterface | null
  } = {},
): Promise<SignedInAccountsRead> => {
  const now = deps.now ?? new Date()
  const reads = await Promise.all(presented.map((cookie) =>
    readPresented(prisma, cookie, now, deps.uoaDirectoryRefreshDeps ?? {}, deps.here ?? null)))
  return {
    accounts: reads.flatMap((read) => read.kind === 'live' ? [read.account] : []),
    endedSlots: reads.flatMap((read) => read.kind === 'ended' ? [read.slot] : []),
  }
}
