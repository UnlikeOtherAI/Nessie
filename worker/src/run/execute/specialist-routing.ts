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
      'Designed specialists: agent_specialist_status reads your configured roster and current assignments. '
        + 'Use it to discover which colleagues are available and when to use them. Each has its own '
        + 'instructions, tools and model. Their private details are read only when needed.',
      'Use agent_specialist_delegate for a matching specialist job. Send a self-contained brief, '
        + 'necessary authorized context, expected output and review criteria. Independent assignments '
        + 'can run together; dependsOn names invocation IDs whose results a later job requires.',
      'The coordinator owns the outcome: continue independent work, then finish your turn. Results '
        + 'resume you automatically for review and synthesis. Do not poll, fabricate a result, or '
        + 'ask a specialist to manually delegate back. Resolve failures or ask the person only when '
        + 'their input is needed. Delegation preserves permissions and shares the task budget.',
    )
    if (facts.hasSpecialistHire) {
      lines.push('When the person asks you to use a sub-agent or a cheaper helper and your roster has none '
        + 'that fits, agent_specialist_hire adds a ready-made one that stays on your roster.')
    }
  }
  if (facts.hasDelegate) {
    lines.push('Temporary workers: delegate starts a disposable discovery branch. Use it for focused '
      + 'search, documentation inspection or independent analysis and work from its concise result. '
      + 'Give it the relevant context explicitly. It cannot start another delegation.')
  }
  if (facts.hasHistoryLookup) {
    lines.push('history_lookup is a temporary reader for one conversation; use it for focused history questions.')
  }
  if (facts.hasSpawnSubtask) {
    lines.push('spawn_subtask starts a tracked temporary worker for a bounded task. It is not a saved '
      + 'specialist relationship. Specialists can use temporary workers too when their toolset permits it.')
  }
  return lines.length ? ['Delegating work:', ...lines].join('\n') : null
}
