import type { PrismaClient } from '@prisma/client'
import {
  listLiveTeamPeopleWithNames,
} from '@nessie/team-admin'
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
  readTeamPeople: typeof listLiveTeamPeopleWithNames,
): Promise<PresentedRead> => {
  const record = await readLiveRefreshSession(prisma, cookie.rawToken, now)
  if (!record) {
    // Only a named slot is ever forgotten, and only once its whole family has
    // ended; the original cookie is shared with clients that send no slot.
    return cookie.slot !== null && await isRefreshSignInEnded(prisma, cookie.rawToken, now)
      ? { kind: 'ended', slot: cookie.slot }
      : { kind: 'skipped' }
  }
  let currentTeamRead: ReturnType<typeof readTeamPeople> | undefined
  const readCurrentTeam = (...args: Parameters<typeof readTeamPeople>) => {
    currentTeamRead ??= readTeamPeople(...args)
    return currentTeamRead
  }
  const scope = await loadSignedInScope(prisma, record, uoaDirectoryRefreshDeps, readCurrentTeam)
  const providerType = AuthProviderResponseTypeSchema.safeParse(record.providerType)
  if (!scope || !providerType.success) return { kind: 'skipped' }
  let profile: { avatarUrl?: string; displayName: string | null; email: string | null } | null = null
  if (scope.kind === 'uoa') {
    // Scope validation already read this exact account's roster. Reuse only
    // within this cookie read; never share it across account slots.
    const person = (await readCurrentTeam(prisma, {
      organizationId: scope.context.organizationId,
      teamId: scope.context.teamId,
      userId: record.userId,
      uoaIdentity: scope.identity,
    })).find((entry) => entry.userId === record.userId)
    profile = person ? {
      ...(person.avatarImageUrl ? { avatarUrl: person.avatarImageUrl } : {}),
      displayName: person.displayName,
      email: person.email,
    } : null
  } else {
    const user = await prisma.user.findUnique({
      where: { id: record.userId },
      select: { avatarUrl: true, displayName: true, email: true, id: true },
    })
    if (!user) return { kind: 'skipped' }
    profile = { avatarUrl: user.avatarUrl ?? undefined, displayName: user.displayName, email: user.email }
  }
  return {
    account: {
      slot: cookie.slot,
      user: {
        id: parseUserId(record.userId),
        email: profile?.email ?? null,
        displayName: profile?.displayName ?? null,
        ...(profile?.avatarUrl ? { avatarUrl: profile.avatarUrl } : {}),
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
 * exactly what the browser could already switch to on its own. Local accounts
 * use their local profile; each UOA account must first pass its own exact-team
 * roster check, whose current row supplies its profile. If that check is
 * unavailable the account is omitted without clearing its live cookie.
 * Nothing is persisted and no refresh cookie is rotated.
 */
export const readSignedInAccounts = async (
  prisma: PrismaClient,
  presented: readonly PresentedRefreshCookie[],
  deps: {
    now?: Date
    readTeamPeople?: typeof listLiveTeamPeopleWithNames
    uoaDirectoryRefreshDeps?: UoaDirectoryRefreshDeps
  } = {},
): Promise<SignedInAccountsRead> => {
  const now = deps.now ?? new Date()
  const reads = await Promise.all(presented.map((cookie) =>
    readPresented(prisma, cookie, now, deps.uoaDirectoryRefreshDeps ?? {},
      deps.readTeamPeople ?? listLiveTeamPeopleWithNames)))
  return {
    accounts: reads.flatMap((read) => read.kind === 'live' ? [read.account] : []),
    endedSlots: reads.flatMap((read) => read.kind === 'ended' ? [read.slot] : []),
  }
}
