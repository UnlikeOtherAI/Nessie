/** UI ownership only; server admission and durable mutation recovery remain independent. */
export type PageSaveAttempt = {
  bindEditorOwner: (isCurrent: () => boolean) => void
  completeDraft: () => boolean
  ownsCurrentDraft: () => boolean
}
