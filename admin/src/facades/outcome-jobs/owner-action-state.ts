import type { GoalOwner } from '@nessie/schemas'
import { useMutationState } from '@tanstack/react-query'
import { useTeamContentContext } from '../../providers/useTeamContentContext'

/** The job and its goal have one set of decisions, even when both views are open. */
export const useOwnerActionState = (owner: GoalOwner) => {
  const { generation } = useTeamContentContext()
  const scope = { id: `work:${generation}:${owner.kind}:${owner.id}` }
  const latest = useMutationState({
    filters: { predicate: mutation => mutation.options.scope?.id === scope.id },
    select: mutation => ({ status: mutation.state.status, error: mutation.state.error }),
  }).at(-1)
  return { scope, busy: latest?.status === 'pending', latestError: latest?.error }
}
