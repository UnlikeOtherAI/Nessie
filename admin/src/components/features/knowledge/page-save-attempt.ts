import type { PageCreationRecovery } from '../../../facades/knowledge/page-creation-recovery-state'

/** UI ownership only; server admission and durable mutation recovery remain independent. */
export type PageSaveAttempt = {
  /** The revision that supplied the words, before any background refetch. */
  baseRevision?: number
  creation?: PageCreationRecovery
  bindEditorOwner: (isCurrent: () => boolean) => void
  completeDraft: () => boolean
  ownsCurrentDraft: () => boolean
}
