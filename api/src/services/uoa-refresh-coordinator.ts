import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { PreparedLiveTeamPeopleError } from '@nessie/team-admin'

import { UoaRefreshBindingError } from './refresh-token-uoa.js'
import { resolveExternalTeamSelection } from './identity-display.js'
import {
  advanceUoaLocalSessionBindingInTransaction,
  prepareUoaLocalSessionBindingRoster,
  UoaLocalSessionBindingError,
} from './uoa-session-context.js'
import { syncUoaDirectoryAfterSessionCommit } from './uoa-session-context.js'
import {
  refreshUoaSession,
  readUoaLocale,
  UoaSessionRefreshError,
  writeUoaLocale,
  type UoaSessionExchange,
} from './uoa-session.js'
import {
  confirmUoaTeamSwitchAccess,
  materializeUoaTeam,
  materializeUoaTeamSwitch,
} from './uoa-team-switch.js'
import { UoaTeamSwitchError } from './uoa-team-switch-intent.js'

/** Did UOA answer this refresh with a team other than the bound one? */
const teamDrifted = (
  expected: UoaSessionIdentity,
  identity: UoaSessionExchange['identity'],
): boolean => {
  const selected = resolveExternalTeamSelection(identity.team)
  return selected.organizationId !== expected.organizationId
    || selected.teamId !== expected.teamId
}

const safeSwitchCode = (
  error: UoaSessionRefreshError,
): UoaTeamSwitchError['code'] => {
  switch (error.upstreamCode) {
    case 'INTERACTION_REQUIRED':
    case 'TEAM_NOT_AVAILABLE':
    case 'TEAM_SWITCH_CONFLICT':
      return error.upstreamCode
    default:
      return 'TEAM_SWITCH_CONFLICT'
  }
}

export type UoaRefreshCallbackOptions = {
  /**
   * Where a failed system-agent bootstrap on a materialized team is reported
   * (`materializeUoaTeam`); the route hands its request logger in.
   */
  onSystemAgentsBootstrapError: (error: unknown) => void
}

/** One callback set for ordinary refresh and explicit/resumed UOA rescoping. */
export const createUoaRefreshCallbacks = (
  prisma: PrismaClient,
  options: UoaRefreshCallbackOptions,
) => ({
  refreshUoaSession: async (upstream: {
    configUrl: string
    expectedIdentity: UoaSessionIdentity
    refreshToken: string
    userId: string
    localeToWrite?: string
    teamSwitch?: { organizationId: string; teamId: string }
  }) => {
    let refreshed: Awaited<ReturnType<typeof refreshUoaSession>>
    try {
      refreshed = await refreshUoaSession(upstream)
      if (upstream.teamSwitch) {
        await materializeUoaTeamSwitch(prisma, {
          identity: refreshed.identity,
          onSystemAgentsBootstrapError: options.onSystemAgentsBootstrapError,
          target: upstream.teamSwitch,
          userId: upstream.userId,
        })
      } else if (
        teamDrifted(upstream.expectedIdentity, refreshed.identity)
      ) {
        // An ordinary refresh whose successor names a different team is
        // adopted, not refused (see `refreshUoaSession`). Adoption has to land
        // on a real local org/project/team, so it materializes the successor's
        // own team exactly as a switch materializes its target — and the
        // binding advance then fails closed if it still does not resolve.
        // Same-team refreshes — every ordinary rotation — skip this
        // entirely and are byte-identical to before.
        await materializeUoaTeam(prisma, {
          identity: refreshed.identity,
          onSystemAgentsBootstrapError: options.onSystemAgentsBootstrapError,
          userId: upstream.userId,
        })
      }
    } catch (error) {
      if (
        error instanceof UoaSessionRefreshError
        && error.safeTeamSwitchFailure
      ) {
        throw new UoaTeamSwitchError(
          safeSwitchCode(error),
          'UnlikeOtherAI refused the requested team switch.',
          true,
        )
      }
      throw error
    }
    const selected = resolveExternalTeamSelection(
      refreshed.identity.team,
    )
    if (!selected.organizationId || !selected.teamId) {
      throw new UoaRefreshBindingError(
        'UnlikeOtherAI did not return the bound session team.',
      )
    }
    return {
      accessToken: refreshed.accessToken,
      identity: {
        organizationId: selected.organizationId,
        subject: refreshed.identity.externalSubject,
        teamId: selected.teamId,
        tokenVersion: refreshed.identity.uoaTokenVersion,
      } satisfies UoaSessionIdentity,
      refreshToken: refreshed.refreshToken,
      refreshTokenExpiresAt: new Date(
        Date.now() + refreshed.refreshTokenExpiresInSeconds * 1_000,
      ),
      // The verified `org` claim travels with the rotation so the binding
      // commit can re-project UOA's roles onto the local membership rows.
      team: refreshed.identity.team,
      teamDirectory: refreshed.teamDirectory,
    }
  },
  syncUoaLocale: async (input: { accessToken: string; localeToWrite?: string }) => {
    if (input.localeToWrite) {
      await writeUoaLocale(input.accessToken, input.localeToWrite)
      return { locale: input.localeToWrite }
    }
    const savedLocale = await readUoaLocale(input.accessToken)
    return typeof savedLocale === 'string' ? { locale: savedLocale } : {}
  },
  prepareUoaSessionBinding: async (input: {
    nextIdentity: UoaSessionIdentity
    previousIdentity: UoaSessionIdentity
    userId: string
  }) => prepareUoaLocalSessionBindingRoster(prisma, {
    identity: input.nextIdentity,
    previousIdentity: input.previousIdentity,
    userId: input.userId,
  }),
  advanceUoaSessionBinding: async (
    input: Omit<Parameters<typeof advanceUoaLocalSessionBindingInTransaction>[1], 'preparedBindingRoster'>
      & { preparedBindingRoster?: Parameters<typeof advanceUoaLocalSessionBindingInTransaction>[1]['preparedBindingRoster'] },
    transaction: Parameters<typeof advanceUoaLocalSessionBindingInTransaction>[0],
  ) => {
    if (!input.preparedBindingRoster) {
      throw new UoaLocalSessionBindingError(
        'The UnlikeOtherAI session roster was not prepared before the refresh transaction.',
      )
    }
    try {
      await advanceUoaLocalSessionBindingInTransaction(transaction, {
        ...input,
        preparedBindingRoster: input.preparedBindingRoster,
      })
    } catch (error) {
      if (error instanceof PreparedLiveTeamPeopleError && error.code === 'expired') {
        throw new UoaSessionRefreshError(
          'The team membership check expired before the refresh could commit.',
          false,
        )
      }
      throw error
    }
  },
  afterUoaSessionBinding: async (input: {
    nextIdentity: UoaSessionIdentity
    userId: string
    teamDirectory?: UoaSessionExchange['teamDirectory']
  }) => syncUoaDirectoryAfterSessionCommit(prisma, input),
  beforeUoaTeamSwitch: async (input: {
    sourceIdentity: UoaSessionIdentity
    target: { organizationId: string; teamId: string }
    userId: string
  }) => confirmUoaTeamSwitchAccess(input),
})
