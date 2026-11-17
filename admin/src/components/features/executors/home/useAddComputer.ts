import { useEffect, useMemo, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { ExecutorScopeSchema, type ExecutorDescriptorReviewResponse } from '@nessie/schemas'
import { useComputerConnection } from '../../../../facades/executors/computers'
import { useExecutorAccess } from '../../../../facades/executors/hooks'
import {
  useClaimExecutorPairing, useExecutorPairingOptions, usePreviewExecutorPairing, useExecutorPairingOutcome,
} from '../../../../facades/executors/pairing'
import { useExecutorSharing, useUpdateExecutorSharing } from '../../../../facades/executors/sharing'
import { useUsers } from '../../../../facades/users/hooks'
import {
  cancelCompanionPairing, confirmCompanionPairing, startCompanionPairing,
} from '../../../../lib/executor-companion'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import type { AddConnection, CodeOutcome, CodeRefusal, FoundComputer, ShareChoice } from './AddComputerDialog'
import type { ComputerOs } from './computers-home-model'

/** About a minute: long enough for a computer that is on, short enough that nobody stares at a spinner. */
export const SLOW_AFTER_MS = 60_000

type Attempt = { executorId: string; pairingId: string; machineName: string; os: ComputerOs }

type Found = FoundComputer & { code: string; expiresAt: string; fingerprint: string }

const refusalOf = (cause: unknown): CodeRefusal => {
  if (!(cause instanceof ApiClientError)) return 'unavailable'
  if (cause.status === 429) return 'tooMany'
  return cause.status === 0 || cause.status >= 500 ? 'unavailable' : 'invalid'
}

const activeRevision = (revisions: ExecutorDescriptorReviewResponse[] | undefined) =>
  [...(revisions ?? [])].sort((left, right) => right.revision - left.revision)
    .find((revision) => revision.reviewStatus === 'active')

/**
 * Add a computer against the API: look the code up and show the person the
 * computer it names, claim it — only when they press Connect — for the
 * current team as their own computer under the name the machine gave itself,
 * then follow it until it is heard from, read what it shares, and share it.
 * Mounted once per opening of the dialog, so nothing from a previous attempt
 * carries into the next.
 */
export const useAddComputer = (nessieAddress: string) => {
  const { me } = useAuthSession()
  const options = useExecutorPairingOptions(true)
  const preview = usePreviewExecutorPairing()
  const claim = useClaimExecutorPairing()
  const [found, setFound] = useState<Found | null>(null)
  const [attempt, setAttempt] = useState<Attempt | null>(null)
  const [waitingSince, setWaitingSince] = useState(0)
  const [slow, setSlow] = useState(false)
  const outcome = useExecutorPairingOutcome(attempt?.pairingId ?? null)
  const executorId = outcome.data?.status === 'reused' ? outcome.data.retainedExecutorId : attempt?.executorId ?? null
  // A cancelled attempt left no computer behind, so there is nothing more to ask about it.
  const status = useComputerConnection(outcome.data?.status === 'cancelled' ? null : executorId)
  const online = status.data?.status === 'online'
  const access = useExecutorAccess(online ? executorId ?? undefined : undefined)
  const teamId = me?.context.teamId
  const sharing = useExecutorSharing(executorId ?? '', attempt ? teamId : undefined)
  const directory = useUsers(attempt !== null)
  const updateSharing = useUpdateExecutorSharing()

  useEffect(() => {
    if (!attempt || online) return
    const timer = window.setTimeout(() => setSlow(true), Math.max(0, waitingSince + SLOW_AFTER_MS - Date.now()))
    return () => window.clearTimeout(timer)
  }, [attempt, online, waitingSince])

  /** Look the code up: nothing is claimed, the person sees which computer it names first. */
  const lookUpCode = async (code: string): Promise<CodeOutcome> => {
    setFound(null)
    try {
      const named = await preview.mutateAsync(code)
      if (Date.parse(named.expiresAt) <= Date.now()) return { ok: false, refusal: 'invalid' }
      setFound({
        code, expiresAt: named.expiresAt, fingerprint: named.fingerprint,
        machineName: named.machineName.trim().slice(0, 120), os: named.platformFacts.platform.os,
      })
      return { ok: true }
    } catch (cause) {
      return { ok: false, refusal: refusalOf(cause) }
    }
  }

  /** The person pressed Connect on the computer they were shown: claim it for the current team. */
  const claimFound = async (named: Found): Promise<CodeOutcome> => {
    if (Date.parse(named.expiresAt) <= Date.now()) return { ok: false, refusal: 'invalid' }
    const choices = options.data ?? (await options.refetch()).data
    if (!choices) return { ok: false, refusal: 'unavailable' }
    // Options name only the team the reader is in now; a computer is always added there.
    const team = choices.teams.length === 1 ? choices.teams[0] : undefined
    if (!team) return { ok: false, refusal: 'noTeam' }
    try {
      const claimed = await claim.mutateAsync({
        code: named.code, fingerprint: named.fingerprint, label: named.machineName, teamId: team.id,
        scope: ExecutorScopeSchema.parse({ kind: 'private', organizationId: choices.organization.id }),
      })
      setAttempt({ executorId: claimed.executorId, pairingId: claimed.pairingId,
        machineName: named.machineName, os: named.os })
      setWaitingSince(Date.now())
      setSlow(false)
      return { ok: true }
    } catch (cause) {
      return { ok: false, refusal: refusalOf(cause) }
    }
  }

  const connectFound = async (): Promise<CodeOutcome> =>
    found ? claimFound(found) : { ok: false, refusal: 'invalid' }

  /**
   * Nessie Desktop asks the computer it runs on for a code, then adds it like
   * any other. The person already chose this very computer, so it is claimed
   * as soon as the code names it.
   */
  const connectThisComputer = async (): Promise<CodeOutcome> => {
    let code: string
    try { code = await startCompanionPairing(nessieAddress) } catch { return { ok: false, refusal: 'unavailable' } }
    let outcome: CodeOutcome = { ok: false, refusal: 'unavailable' }
    try {
      const named = await preview.mutateAsync(code)
      outcome = await claimFound({
        code, expiresAt: named.expiresAt, fingerprint: named.fingerprint,
        machineName: named.machineName.trim().slice(0, 120), os: named.platformFacts.platform.os,
      })
    } catch (cause) {
      outcome = { ok: false, refusal: refusalOf(cause) }
    }
    if (!outcome.ok) {
      await cancelCompanionPairing().catch(() => undefined)
      return outcome
    }
    // The claim already added it; a failure here leaves it unheard from, which the wait then says.
    await confirmCompanionPairing().catch(() => undefined)
    return outcome
  }

  const keepWaiting = () => {
    setSlow(false)
    setWaitingSince(Date.now())
  }

  const share = async ({ everyone, userIds }: ShareChoice): Promise<boolean> => {
    if (!executorId || !teamId) return false
    try {
      if (everyone) {
        await updateSharing.mutateAsync({ executorId, teamId, change: { kind: 'team', enabled: true } })
      }
      for (const userId of userIds) {
        await updateSharing.mutateAsync({
          executorId, teamId, change: { kind: 'person', role: 'use', userId },
        })
      }
      return true
    } catch {
      return false
    }
  }

  const active = activeRevision(access.data?.descriptorRevisions)
  const cancelled = outcome.data?.status === 'cancelled'
    || outcome.data?.status === 'reused' && status.data?.status === 'revoked'
  const connection: AddConnection | null = attempt ? {
    machineName: attempt.machineName,
    os: attempt.os,
    state: online ? 'online' : cancelled ? 'cancelled' : slow ? 'slow' : 'waiting',
    shares: access.data ? { folders: active?.workspaceFolders ?? [], programs: active?.commandAllowlist ?? [] } : null,
  } : null

  // Only the people the computer's team offers, without the reader, who already has it.
  const candidates = sharing.data?.availablePeople
  const users = useMemo(() => {
    const allowed = new Set(candidates?.map((person) => person.userId))
    return (directory.data ?? []).filter((user) => allowed.has(user.id) && user.id !== me?.user.id)
  }, [candidates, directory.data, me?.user.id])

  return {
    connection, connectFound, connectThisComputer, executorId,
    found: found ? { machineName: found.machineName, os: found.os } : null,
    forgetFound: () => setFound(null), keepWaiting, lookUpCode, share, users,
  }
}
