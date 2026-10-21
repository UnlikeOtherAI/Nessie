export type RunSkillFailureNotice = 'skill_unavailable' | 'skill_context_limit' | 'skill_parent_policy'

/** A configuration refusal is actionable product feedback, never a provider retry. */
export class RunSkillAdmissionError extends Error {
  constructor(public readonly notice: RunSkillFailureNotice, options?: ErrorOptions) { super(notice, options) }
}
