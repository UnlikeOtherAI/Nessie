import { useState } from 'react'
import type { z } from 'zod'

import { readTeamContentContext, runInAdmittedTeamContent } from '../lib/team-content-context'
import { useApiClient } from '../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from './finance-page-read'

type Proposal = { id: string; organizationId: string; teamId: string; intentHash: string; status: string }

/** The `channels` namespace words for each proposal state. */
export const financeProposalStatusKey = {
  pending: 'child.approvalGate.statusPending', completed: 'child.approvalGate.statusApproved',
  declined: 'child.approvalGate.statusRejected', cancelled: 'child.approvalGate.statusCancelled',
  expired: 'child.approvalGate.statusExpired',
} as const

/** The owning Finance record supplies its strict review schema and record match. */
export function useFinanceProposalReview<T extends Proposal>({
  key, listPath, proposalId, schema, matches, onCompleted,
}: {
  key: readonly unknown[]
  listPath: string
  proposalId?: string
  schema: z.ZodType<T>
  matches: (row: T) => boolean
  onCompleted: () => void
}) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  const [active, setActive] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<{ error: unknown }>()
  const target = proposalId ?? active
  const path = '/api/finance/proposals/'
  const accepted = (proposal: T) => proposal.organizationId === admission.organizationId
    && proposal.teamId === admission.teamId && matches(proposal)
  const proposals = useFinancePageRead([...key, target], async () => {
    const rows = target ? [schema.parse(await api.get(path + target))] : schema.array().parse(await api.get(listPath))
    if (!rows.every(row => accepted(row) && (!target || row.id === target))) throw new Error('Proposal scope mismatch')
    return rows
  }, true)

  const decide = async (row: T, decision: 'approved' | 'declined') => {
    if (!proposals.canUse() || saving) return
    const scope = readTeamContentContext()
    setSaving(true)
    setFailure(undefined)
    try {
      const result = await runInAdmittedTeamContent(scope, async () => schema.parse(
        await api.post(`${path}${row.id}/decision`, { decision, intentHash: row.intentHash })))
      if (!accepted(result) || result.id !== row.id) throw new Error('Proposal scope mismatch')
      setActive(row.id)
      if (result.status === 'completed') onCompleted()
      proposals.refetch()
    } catch (error) {
      setFailure({ error })
      proposals.refetch()
    } finally { setSaving(false) }
  }
  return { ...proposals, target, saving, failure, decide }
}
