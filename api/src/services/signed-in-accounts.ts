import { resolveUoaPersonDisplays } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import {
  AuthProviderResponseTypeSchema,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  parseUserId,
  type SignedInAccount,
} from '@nessie/schemas'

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
    prisma.user.findUnique({
      where: { id: record.userId },
      select: { avatarUrl: true, displayName: true, email: true, id: true, uoaSub: true },
    }),
  ])
  const providerType = AuthProviderResponseTypeSchema.safeParse(record.providerType)
  if (!scope || !user || !providerType.success) return { kind: 'skipped' }
  const profile = scope.kind === 'uoa'
    ? (await resolveUoaPersonDisplays({ externalOrgId: scope.identity.organizationId,
        externalTeamId: scope.identity.teamId, subjects: [scope.identity.subject],
        identity: scope.identity })).get(scope.identity.subject)
    : undefined
  if (scope.kind === 'uoa' && !profile) return { kind: 'skipped' }

  return {
    account: {
      slot: cookie.slot,
      user: {
        id: parseUserId(user.id),
        email: profile ? profile.email : user.email,
        displayName: profile ? profile.displayName : user.displayName,
        ...((profile?.avatarUrl ?? user.avatarUrl) ? { avatarUrl: profile?.avatarUrl ?? user.avatarUrl ?? undefined } : {}),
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
 * read from UOA for SSO sessions, as `GET /api/auth/me` reads it, and nothing is persisted.
 */
export const readSignedInAccounts = async (
  prisma: PrismaClient,
  presented: readonly PresentedRefreshCookie[],
  deps: { now?: Date; uoaDirectoryRefreshDeps?: UoaDirectoryRefreshDeps } = {},
): Promise<SignedInAccountsRead> => {
  const now = deps.now ?? new Date()
  const reads = await Promise.all(presented.map((cookie) =>
    readPresented(prisma, cookie, now, deps.uoaDirectoryRefreshDeps ?? {})))
  return {
    accounts: reads.flatMap((read) => read.kind === 'live' ? [read.account] : []),
    endedSlots: reads.flatMap((read) => read.kind === 'ended' ? [read.slot] : []),
  }
}
