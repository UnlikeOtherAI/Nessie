export type SpecialistRoutingFacts = {
  hasDelegate: boolean
  hasHistoryLookup: boolean
  hasSpawnSubtask: boolean
  hasSpecialistDelegate: boolean
  /** Resolved only on a live person's turn, for an agent that may add to its own roster. */
  hasSpecialistHire?: boolean
  hasSpecialistStatus: boolean
}

/** Tool availability is structural; the model decides which work merits delegation. */
export const buildSpecialistRoutingBlock = (facts: SpecialistRoutingFacts): string | null => {
  const lines: string[] = []
  if (facts.hasSpecialistDelegate && facts.hasSpecialistStatus) {
    lines.push(
      'agent_specialist_status lists your roster and assignments. agent_specialist_delegate takes authorized context, deliverables and review criteria. '
      + 'Parallelize independent work; dependsOn takes prerequisite invocation IDs. Review results on automatic resume. '
      + 'Continue independent work then end the turn without polling. Workers share permissions and budget; you own delivery.',
    )
    if (facts.hasSpecialistHire) {
      lines.push('If asked for a helper and none fits, agent_specialist_hire adds a lasting roster member.')
    }
  }
  if (facts.hasDelegate) {
    lines.push('delegate returns focused research from a temporary worker. Supply relevant context. It cannot delegate.')
  }
  if (facts.hasHistoryLookup) lines.push('history_lookup reads one conversation for a focused question.')
  if (facts.hasSpawnSubtask) lines.push('spawn_subtask tracks a bounded temporary assignment, including from an eligible specialist.')
  return lines.length ? ['Delegating work:', ...lines].join('\n') : null
}
