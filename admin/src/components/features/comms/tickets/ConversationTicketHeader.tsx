import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Notice } from '../../../primitives/Notice'
import { SkeletonBlock } from '../../../primitives/Skeleton'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { Textarea } from '../../../shared/FormControls'
import type { PatchTaskDraft } from '../../projects/kanban/task-dialog-draft'
import type { TaskDialogSourceView } from '../../projects/kanban/useTaskDialogCreate'

export type DraftDestination = { projectId: string; boardId: string | null; boardKey: string }
export type DraftFailure = 'model' | 'credits' | 'failed'
export type DraftRequest = (
  destination: DraftDestination, patchDraft: PatchTaskDraft, instruction?: string,
) => Promise<void>

export type DraftState =
  | { status: 'idle' }
  | { status: 'manual' }
  | { status: 'drafting'; boardKey: string }
  | { status: 'drafted'; boardKey: string; language: string }
  | { status: 'failed'; boardKey: string; failure: DraftFailure }

type HeaderProps = {
  clientName: string
  state: DraftState
  view: TaskDialogSourceView
  onRequest: DraftRequest
  /** Starts the first draft; does nothing after it has once started. */
  onAutoRequest: DraftRequest
  onWriteMyself: () => void
}

const languageLabel = (tag: string, locale: string): string => {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}

/**
 * Above the ticket fields: where the ticket comes from, the draft's progress,
 * and Draft again with an optional hint. A draft starts by itself only for an
 * empty ticket, once its board is known; a board change never redrafts by
 * itself, because that spends credits and replaces the person's edits.
 */
export const ConversationTicketHeader = ({
  clientName, state, view, onRequest, onAutoRequest, onWriteMyself,
}: HeaderProps) => {
  const { t, i18n } = useTranslation('comms')
  const [instructionOpen, setInstructionOpen] = useState(false)
  const [instruction, setInstruction] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const { projectId, boardId, draft, patchDraft } = view
  const boardKey = projectId ? `${projectId}:${boardId ?? 'default'}` : null
  const destination = projectId && boardKey ? { projectId, boardId, boardKey } : null
  const empty = !draft.title.trim() && !draft.detail.trim()

  // Starts once per empty ticket, when its board is first known.
  useEffect(() => {
    if (state.status === 'idle' && destination && empty) void onAutoRequest(destination, patchDraft)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the request and patch are stable per dialog
  }, [destination?.boardKey, empty, state.status])

  // A type is its board's: a draft written for another board keeps no type here.
  const draftedFor = 'boardKey' in state ? state.boardKey : null
  const boardChanged = draftedFor !== null && boardKey !== null && draftedFor !== boardKey
  useEffect(() => {
    if (boardChanged && draft.typeId) patchDraft({ typeId: null })
  // eslint-disable-next-line react-hooks/exhaustive-deps -- clears once per board change
  }, [boardChanged])

  const redraft = () => {
    if (!destination) return
    setConfirmOpen(false)
    setInstructionOpen(false)
    void onRequest(destination, patchDraft, instruction.trim() || undefined)
  }
  const askRedraft = () => (empty ? redraft() : setConfirmOpen(true))

  return (
    <div className="mb-4 grid gap-2 text-sm">
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[color:var(--tx2)]">
        <span>{t('tickets.from', { name: clientName })}</span>
        {state.status === 'drafted' && !boardChanged ? (
          <span className="text-xs text-[color:var(--tx3)]">
            {t('tickets.writtenIn', { language: languageLabel(state.language, i18n.language) })}
          </span>
        ) : null}
      </p>

      {state.status === 'drafting' ? (
        <div aria-live="polite" className="grid gap-2" role="status">
          <span className="flex items-center justify-between gap-3 text-[color:var(--tx2)]">
            {t('tickets.drafting')}
            <button className="comms-text-button" onClick={onWriteMyself} type="button">{t('tickets.writeMyself')}</button>
          </span>
          <SkeletonBlock className="h-3 w-3/4" />
          <SkeletonBlock className="h-3 w-1/2" />
        </div>
      ) : null}

      {state.status === 'failed' && !boardChanged ? (
        <Notice role="alert" size="sm" tone={state.failure === 'failed' ? 'danger' : 'warning'}>
          <span className="flex flex-wrap items-center justify-between gap-2">
            {state.failure === 'model' ? t('tickets.modelUnavailable')
              : state.failure === 'credits' ? t('tickets.noCredits') : t('tickets.draftFailed')}
            {state.failure === 'failed' ? (
              <button className="comms-text-button" onClick={redraft} type="button">{t('tickets.retry')}</button>
            ) : null}
          </span>
        </Notice>
      ) : null}

      {destination && state.status !== 'drafting' && (state.status !== 'failed' || state.failure === 'failed' || boardChanged) ? (
        instructionOpen ? (
          <div className="grid gap-2">
            <Textarea
              aria-label={t('tickets.instructionLabel')}
              maxLength={500}
              onChange={(event) => setInstruction(event.target.value)}
              placeholder={t('tickets.instructionPlaceholder')}
              rows={2}
              value={instruction}
            />
            <span className="flex justify-end gap-2">
              <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => setInstructionOpen(false)} type="button">
                {t('tickets.cancel')}
              </button>
              <button className="admin-button admin-button-primary admin-button-compact" onClick={askRedraft} type="button">
                {t('tickets.draft')}
              </button>
            </span>
          </div>
        ) : (
          <span className="flex flex-wrap items-center gap-2">
            {boardChanged ? <span className="text-[color:var(--tx2)]">{t('tickets.boardChanged')}</span> : null}
            <button className="comms-text-button" onClick={() => setInstructionOpen(true)} type="button">
              {state.status === 'drafted' || state.status === 'failed' ? t('tickets.draftAgain') : t('tickets.draftWithAi')}
            </button>
          </span>
        )
      ) : null}

      <ConfirmDialog
        body={t('tickets.replaceBody')}
        confirmLabel={t('tickets.replace')}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={redraft}
        open={confirmOpen}
        title={t('tickets.replaceTitle')}
      />
    </div>
  )
}
