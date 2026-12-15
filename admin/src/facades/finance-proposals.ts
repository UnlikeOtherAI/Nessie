import { useEffect, useMemo, useState } from 'react'
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import type { z } from 'zod'

import { isCurrentTeamContent, readTeamContentContext, runInAdmittedTeamContent } from '../lib/team-content-context'
import { useApiClient } from '../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from './finance-page-read'

type Proposal = { id: string; organizationId: string; teamId: string; intentHash: string; status: string }
type Attempt = { id: string; phase: 'sending' | 'recovering' | 'refreshed' }

/** The `channels` namespace words for each proposal state. */
export const financeProposalStatusKey = {
  pending: 'child.approvalGate.statusPending', completed: 'child.approvalGate.statusApproved',
  declined: 'child.approvalGate.statusRejected', cancelled: 'child.approvalGate.statusCancelled',
  expired: 'child.approvalGate.statusExpired',
} as const

/** The owning Finance record supplies its strict review schema and record match. */
export function useFinanceProposalReview<T extends Proposal>({
  key, listPath, proposalId, schema, matches, onCompleted, submitDecision,
}: {
  key: readonly unknown[]
  listPath: string
  proposalId?: string
  schema: z.ZodType<T>
  matches: (row: T) => boolean
  onCompleted: (row: T) => void
  submitDecision?: (row: T, decision: 'approved' | 'declined') => Promise<unknown>
}) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  const client = useQueryClient()
  // Keep only the attempt ID and phase across remounts. Every decision is read under a fresh lease.
  const attemptKey = useMemo(() => ['finance-proposal-attempt', admission.identity, listPath], [admission.identity, listPath])
  const { data: attempt } = useQuery<Attempt>({ queryKey: attemptKey, queryFn: skipToken })
  const [failure, setFailure] = useState<{
    id: string; identity: string; error: unknown; status: 'completed' | 'declined'
  }>()
  const saving = attempt?.phase === 'sending'
  const target = proposalId ?? attempt?.id
  const path = '/api/v1/finance/proposals/'
  const accepted = (proposal: T) => proposal.organizationId === admission.organizationId
    && proposal.teamId === admission.teamId && matches(proposal)
  const proposals = useFinancePageRead([...key, target], async () => {
    const rows = target ? [schema.parse(await api.get(path + target))] : schema.array().parse(await api.get(listPath))
    if (!rows.every(row => accepted(row) && (!target || row.id === target))) throw new Error('Proposal scope mismatch')
    return rows
  }, !saving)
  const { canUse } = proposals
  const current = proposals.data?.find(row => row.id === target)
  useEffect(() => {
    if (current?.status !== 'completed' || !canUse()) return
    const latest = client.getQueryData<Attempt>(attemptKey)
    if (latest?.id !== current.id || latest.phase !== 'recovering') return
    client.setQueryData<Attempt>(attemptKey, { id: current.id, phase: 'refreshed' })
    onCompleted(current)
  }, [attemptKey, canUse, client, current, onCompleted])

  const decide = async (row: T, decision: 'approved' | 'declined', declaration?: unknown) => {
    if (!canUse() || row.status !== 'pending' || client.getQueryData<Attempt>(attemptKey)?.phase === 'sending') return
    const scope = readTeamContentContext()
    client.setQueryData<Attempt>(attemptKey, { id: row.id, phase: 'sending' })
    setFailure(undefined)
    try {
      const result = await runInAdmittedTeamContent(scope, async () => schema.parse(submitDecision
        ? await submitDecision(row, decision)
        : await api.post(`${path}${row.id}/decision`, { decision, intentHash: row.intentHash,
          ...(declaration === undefined ? {} : { declaration }) })))
      if (!accepted(result) || result.id !== row.id) throw new Error('Proposal scope mismatch')
    } catch (error) {
      if (isCurrentTeamContent(scope)) setFailure({
        id: row.id, identity: admission.identity, error, status: decision === 'approved' ? 'completed' : 'declined',
      })
    } finally {
      // A terminal proposal disappears from the pending list, including after a lost response.
      if (isCurrentTeamContent(scope)) client.setQueryData<Attempt>(attemptKey, { id: row.id, phase: 'recovering' })
    }
  }
  const currentFailure = failure?.identity === admission.identity && failure.id === target
    && failure.status !== current?.status ? failure : undefined
  return { ...proposals, target, saving, failure: currentFailure, decide }
}
