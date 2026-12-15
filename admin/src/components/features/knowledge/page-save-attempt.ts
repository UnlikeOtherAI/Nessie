import type { PageCreationRecovery } from '../../../facades/knowledge/page-creation-recovery-state'

/** UI ownership only; server admission and durable mutation recovery remain independent. */
export type PageSaveAttempt = {
  creation?: PageCreationRecovery
  bindEditorOwner: (isCurrent: () => boolean) => void
  completeDraft: () => boolean
  ownsCurrentDraft: () => boolean
}
