export const HELDOUT_LANGUAGES = ['en', 'cs', 'es', 'de'] as const
export type HeldOutLanguage = typeof HELDOUT_LANGUAGES[number]

/** Review metadata never enters a model message or a production intent classifier. */
export type HeldOutCaseFixture = {
  caseId: string
  source: string
  target: string
  scope: readonly string[]
  /** Exact task-data literals, not translated intent keywords. */
  literals: readonly string[]
  prompts: Readonly<Record<HeldOutLanguage, string>>
}
