import { sameOriginalAssurance, type UoaRefreshRequest } from './uoa-refresh-original.js'
import type { EncryptionKeyRingInput, UoaAssuranceResolver } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { UoaRefreshBindingError } from './refresh-token-uoa.js'
import { resolveExternalTeamSelection } from './identity-display.js'
import { advanceUoaLocalSessionBindingInTransaction } from './uoa-session-context.js'
import { syncUoaDirectoryAfterSessionCommit } from './uoa-session-context.js'
import {
  refreshUoaSession,
  readUoaLocale,
  UoaSessionRefreshError,
  writeUoaLocale,
  type UoaSessionExchange,
  type UoaSessionHttpDeps,
} from './uoa-session.js'
import { confirmUoaTeamSwitchAccess, materializeUoaTeamSwitch } from './uoa-team-switch.js'
import { UoaTeamSwitchError } from './uoa-team-switch-intent.js'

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
  assuranceResolver?: UoaAssuranceResolver
  http?: UoaSessionHttpDeps
  encryption: EncryptionKeyRingInput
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
  refreshUoaSession: async (upstream: UoaRefreshRequest) => {
    let refreshed: Awaited<ReturnType<typeof refreshUoaSession>>
    try {
      refreshed = await refreshUoaSession({ ...upstream, ...options.http })
      const original = upstream.expectedAssurance
      if (original?.id !== upstream.expectedIdentity.assuranceCredentialId
        || !sameOriginalAssurance(original, refreshed.assurance)) {
        throw new UoaRefreshBindingError('UnlikeOtherAI refresh replaced its original session proof.')
      }
      const selected = resolveExternalTeamSelection(refreshed.identity.team)
      if (original && (selected.organizationId !== upstream.expectedIdentity.organizationId
        || selected.teamId !== upstream.expectedIdentity.teamId)) {
        throw new UoaRefreshBindingError('UnlikeOtherAI refresh replaced its original selected scope.')
      }
      // Parsing assigns an ephemeral local UUID. Reuse custody only after every
      // provider-owned original field and confidential reference matches.
      if (original && refreshed.assurance) {
        refreshed.assurance = { ...refreshed.assurance, id: original.id }
        refreshed.identity = { ...refreshed.identity, assuranceCredentialId: original.id }
      }
      if (upstream.teamSwitch) {
        // Legacy no-proof explicit grants retain exact target confirmation and
        // product bootstrap. No original custody is issued along this path.
        await confirmUoaTeamSwitchAccess({ sourceIdentity: {
          subject: refreshed.identity.externalSubject,
          organizationId: upstream.teamSwitch.organizationId, teamId: upstream.teamSwitch.teamId,
          tokenVersion: refreshed.identity.uoaTokenVersion,
          assuranceCredentialId: refreshed.identity.assuranceCredentialId,
        }, target: upstream.teamSwitch }, { assuranceResolver: options.assuranceResolver })
        await materializeUoaTeamSwitch(prisma, { identity: refreshed.identity,
          onSystemAgentsBootstrapError: options.onSystemAgentsBootstrapError,
          target: upstream.teamSwitch, userId: upstream.userId })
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
      assurance: refreshed.assurance,
      identity: {
        organizationId: selected.organizationId,
        subject: refreshed.identity.externalSubject,
        teamId: selected.teamId,
        tokenVersion: refreshed.identity.uoaTokenVersion,
        assuranceCredentialId: refreshed.identity.assuranceCredentialId,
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
  advanceUoaSessionBinding: async (
    input: Parameters<typeof advanceUoaLocalSessionBindingInTransaction>[1],
    transaction: Parameters<typeof advanceUoaLocalSessionBindingInTransaction>[0],
  ) => {
    await advanceUoaLocalSessionBindingInTransaction(transaction, input)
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
  }) => {
    if (input.sourceIdentity.tokenVersion === null) {
      throw new UoaRefreshBindingError('UnlikeOtherAI source session proof is incomplete.')
    }
  },
})
