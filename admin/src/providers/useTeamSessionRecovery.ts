import { useCallback } from 'react'
import type { MeResponse } from '@nessie/schemas'
import i18n from '../i18n/i18n'
import {
  captureTeamSessionSource,
  classifyTeamSessionPayload,
  createAuthSessionApi,
  createSessionMutationCoordinator,
  type ExpectedTeamTarget,
  type ExternalLoginInput,
  type RecoverTeamSessionInput,
  type SessionPayload,
  type SwitchContextInput,
  type SwitchUoaTeamInput,
} from '@nessie/client-core'
import { importedSessionScopeMessage } from '../lib/imported-session-policy'
import { isNativeShell } from '../lib/tenant-navigation'
import type { AmbientRefreshGateHost } from './ambient-refresh-gate-host'

type UseTeamSessionRecoveryInput = {
  accountSlotRef: { current: string | null }
  ambientRefreshGate: AmbientRefreshGateHost
  authApi: ReturnType<typeof createAuthSessionApi>
  // The bearer that a pasted debug dump installed, if the live one is it. A
  // dump carries no refresh credential, so it can never be re-scoped.
  importedSessionTokenRef: { current: string | null }
  meRef: { current: MeResponse | null }
  sessionMutations: ReturnType<typeof createSessionMutationCoordinator>
  tokenRef: { current: string | null }
}

/**
 * The three entry points that move a session to a different UOA team: the
 * external-auth recovery exchange and the two switches. All of them queue
 * through the one session coordinator and read the live bearer/identity from
 * the provider's refs, which is why the refs are parameters rather than
 * closures — nothing here holds session state of its own.
 */
export const useTeamSessionRecovery = ({
  accountSlotRef,
  ambientRefreshGate,
  authApi,
  importedSessionTokenRef,
  meRef,
  sessionMutations,
  tokenRef,
}: UseTeamSessionRecoveryInput) => {
  const recoveryExchange = useCallback(async (
    // A browser code, or `teamSession`: UOA issues the target from this session's own sign-in.
    input: ExternalLoginInput | { teamSession: true; activeTeamHandoff?: true },
    expectedTeam: ExpectedTeamTarget,
    sourceUserId: string,
  ): Promise<SessionPayload> => {
    if (!('teamSession' in input) && input.providerId !== 'uoa') {
      throw new Error(i18n.t('teamRecovery.uoaOnly', { ns: 'auth' }))
    }
    // The bearer AND the source session are captured lexically inside the
    // queued thunk — immediately before the request is sent — so the
    // classification compares against the session that is current when the
    // mutation actually runs, not when it was enqueued. The guard closure
    // reads that same lexical binding for BOTH the direct payload and the one
    // opaque-refresh winner, whose raw response carries no request-local
    // proof — nothing is ever attached to the payload itself.
    //
    // This binding is per CALL, deliberately. Hoisting it to a ref would let
    // a second concurrent recovery overwrite the source the first one is
    // about to classify against — the exact race this shape avoids.
    const sourceSlot = accountSlotRef.current
    let capturedSource: ReturnType<typeof captureTeamSessionSource> = null
    const recovered = sessionMutations.runGuarded(
      () => {
        const currentToken = tokenRef.current
        if (typeof currentToken !== 'string' || currentToken.length === 0) {
          throw new Error(i18n.t('teamRecovery.activeSessionRequired', { ns: 'auth' }))
        }
        const currentMe = meRef.current
        if (!currentMe) {
          throw new Error(i18n.t('teamRecovery.activeSessionRequired', { ns: 'auth' }))
        }
        const source = captureTeamSessionSource(currentMe)
        if (!source) {
          throw new Error(i18n.t('teamRecovery.uoaOnly', { ns: 'auth' }))
        }
        // Compare inside the mutation queue, before exchanging the code or
        // rotating cookies. Another tab may have selected an account while
        // this document was at the provider or while this mutation waited.
        if (!sourceUserId || source.userId !== sourceUserId || accountSlotRef.current !== sourceSlot) {
          throw new Error(i18n.t('teamRecovery.unverifiedRenewal', { ns: 'auth' }))
        }
        capturedSource = source
        const recoveryInput: RecoverTeamSessionInput = 'teamSession' in input
          ? { expectedTeam, providerId: 'uoa', teamSession: true,
              ...(input.activeTeamHandoff ? { activeTeamHandoff: input.activeTeamHandoff } : {}) }
          : {
              code: input.code,
              codeVerifier: input.codeVerifier,
              expectedTeam,
              providerId: 'uoa',
              redirectUri: input.redirectUri,
              ...(input.organizationId ? { organizationId: input.organizationId } : {}),
              ...(input.theme === undefined ? {} : { theme: input.theme }),
              ...(input.browserHandoff ? { browserHandoff: input.browserHandoff } : {}),
              ...(input.activeTeamHandoff ? { activeTeamHandoff: input.activeTeamHandoff } : {}),
            }
        return authApi.recoverTeamSession(currentToken, recoveryInput)
      },
      (payload) => {
        // Defense in depth behind the API's pre-issuance rejection, as a
        // three-way classification against the lexically captured source:
        // exact target succeeds; the preserved source session is applied but
        // the recovery rejects as a non-switch; anything else is foreign. If
        // the thunk never captured a source the guard fails closed (foreign).
        if (!capturedSource) {
          return {
            kind: 'foreign',
            message: i18n.t('teamRecovery.unverifiedRenewal', { ns: 'auth' }),
          }
        }
        const outcome = classifyTeamSessionPayload(payload, expectedTeam, capturedSource)
        if (outcome.kind === 'target') return outcome
        return {
          ...outcome,
          message: i18n.t(
            outcome.kind === 'source' ? 'teamRecovery.switchDidNotComplete' : 'teamRecovery.wrongTeam',
            { ns: 'auth' },
          ),
        }
      },
    )
    const payload = await recovered
    // A valid explicit recovery — exact target applied — reopens ambient
    // refresh; a rejected non-switch or foreign payload never does.
    ambientRefreshGate.reopen()
    return payload
  }, [accountSlotRef, ambientRefreshGate, authApi, meRef, sessionMutations, tokenRef])

  const assertReScopable = useCallback((): void => {
    if (tokenRef.current && importedSessionTokenRef.current === tokenRef.current) {
      throw new Error(importedSessionScopeMessage())
    }
  }, [importedSessionTokenRef, tokenRef])

  // Bind queued work to the invoking account, while allowing its bearer to
  // rotate in a predecessor. Read the imported-session marker again at dequeue.
  const captureSwitchSource = useCallback(() => {
    assertReScopable()
    const userId = meRef.current?.user.id
    const slot = accountSlotRef.current
    return () => {
      assertReScopable()
      if (!userId || meRef.current?.user.id !== userId || accountSlotRef.current !== slot
        || !tokenRef.current) {
        throw new Error(i18n.t('teamRecovery.unverifiedRenewal', { ns: 'auth' }))
      }
    }
  }, [accountSlotRef, assertReScopable, meRef, tokenRef])

  const switchContext = useCallback(async (input: SwitchContextInput): Promise<void> => {
    const assertSource = captureSwitchSource()
    await sessionMutations.run(() => {
      assertSource()
      return authApi.switchContext(tokenRef.current, input)
    })
  }, [captureSwitchSource, authApi, sessionMutations, tokenRef])

  const switchUoaTeam = useCallback(async (
    input: SwitchUoaTeamInput,
  ): Promise<SessionPayload> => {
    const assertSource = captureSwitchSource()
    // A native shell never follows a team address, so it never asks for one.
    const { browserHandoff, ...target } = input
    const request: SwitchUoaTeamInput = browserHandoff && !isNativeShell()
      ? { ...target, browserHandoff: true } : target
    return sessionMutations.run(() => {
      assertSource()
      return authApi.switchUoaTeam(tokenRef.current, request)
    })
  }, [captureSwitchSource, authApi, sessionMutations, tokenRef])

  return { recoveryExchange, switchContext, switchUoaTeam }
}
