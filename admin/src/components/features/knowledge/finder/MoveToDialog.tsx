import { useEffect, useMemo, useState } from 'react'
import { KnowledgeFolderPicker, type KnowledgeFolderTarget } from '../../../shared/KnowledgeFolderPicker'
import { useTranslation } from 'react-i18next'
import type { KnowledgeRoot } from '@nessie/schemas'
import { type KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { MovePagesFailure, useKnowledgeRoot, useMovePages, useTransferPages } from '../../../../facades/knowledge/finder-hooks'
import { Dialog } from '../../../shared/Dialog'
import { FormActions } from '../../../shared/FormActions'
import { TransferConsequenceLines, type TransferRefusal } from './TransferPrompt'
import {
  destinationsFromRoot,
  moveToDialogTitle,
  transferRefusalSentence,
} from './transfer-copy'

/**
 * Move to… — the keyboard and menu doorway to the same two operations the drag
 * offers (menus-and-dialogs.md §7, transfer.md §1).
 *
 * The tree lists **every root folder the person can write**, not just the one
 * the item is in, which is what makes a cross-root move reachable without a
 * drag at all. Picking a target in the item's own root keeps the one primary
 * "Move". Picking a target in another root swaps the footer to two secondaries
 * and no primary — a footer with two filled buttons would name no decision, and
 * here there genuinely are two — and the audience and sharing lines appear
 * above it, exactly as the drop-point menu shows them.
 *
 * One root is expanded at a time: its folders are one query, and a dialog that
 * fans out a page list per root folder on open is a dialog that opens slowly on
 * the account that needs it most.
 */

export type MoveToDialogProps = {
  open: boolean
  onClose: () => void
  /** The rows being moved, in selection order. */
  pages: KnowledgePageRecord[]
  /** The root folder they are in now. */
  sourceSpaceId: string
  /** The folder they are in now; `null` is that root's own listing. */
  currentParentPageId: string | null
  root: KnowledgeRoot | undefined
  /** The source column's rows, for the "into itself" walk. */
  pageById: (pageId: string) => KnowledgePageRecord | undefined
}

type Target = KnowledgeFolderTarget

export const MoveToDialog = ({
  currentParentPageId,
  onClose,
  open,
  pageById,
  pages,
  root,
  sourceSpaceId,
}: MoveToDialogProps) => {
  const { t } = useTranslation('knowledgeFinder')
  const rootQuery = useKnowledgeRoot(open && !root)
  const destinations = useMemo(
    () => destinationsFromRoot(root ?? rootQuery.data).filter((space) => space.canWrite),
    [root, rootQuery.data],
  )
  const [expanded, setExpanded] = useState<string | null>(sourceSpaceId)
  const [target, setTarget] = useState<Target | null>(null)
  const [completedIds, setCompletedIds] = useState<string[]>([])
  const remaining = pages.filter(page => !completedIds.includes(page.id))
  const [refusal, setRefusal] = useState<TransferRefusal | null>(null)

  // The item's own root is the one open on arrival, and reopening the dialog on
  // a different item must not leave the previous item's root expanded.
  useEffect(() => {
    if (!open) return
    setCompletedIds([])
    setExpanded(sourceSpaceId)
    setTarget(null)
    setRefusal(null)
  }, [open, sourceSpaceId])

  const movePages = useMovePages()
  const transferPages = useTransferPages()

  const movingIds = useMemo(() => new Set(pages.map((page) => page.id)), [pages])
  const blocked = (spaceId: string) => (pageId: string): string | undefined => {
    if (spaceId !== sourceSpaceId) return undefined
    if (movingIds.has(pageId)) return t('moveIntoSelf')
    let walk = pageById(pageId)
    const seen = new Set<string>()
    while (walk && !seen.has(walk.id)) {
      seen.add(walk.id)
      if (movingIds.has(walk.id)) return t('moveIntoSelf')
      walk = walk.parentPageId ? pageById(walk.parentPageId) : undefined
    }
    return undefined
  }

  const destination = destinations.find((space) => space.spaceId === target?.spaceId)
  const crossRoot = Boolean(target && target.spaceId !== sourceSpaceId)
  const sameRootMoveReady = Boolean(
    target && !crossRoot && target.parentPageId !== currentParentPageId,
  )
  const sharesEnding = remaining.reduce((total, page) => total + (page.shareCount ?? 0), 0)
  const pending = movePages.isPending || transferPages.isPending

  const fail = (error: unknown) => {
    if (error instanceof MovePagesFailure) {
      setCompletedIds(previous => [...previous, ...error.moved.map(page => page.id)])
    }
    const detail = error as { code?: string; message?: string }
    setRefusal({ code: detail.code, message: detail.message })
  }

  const runMove = () => {
    if (!target) return
    movePages.mutate(
      {
        pageIds: remaining.map((page) => page.id),
        parentPageId: target.parentPageId,
        revisions: Object.fromEntries(remaining.map((page) => [page.id, pageById(page.id)?.revision ?? page.revision])),
        spaceId: sourceSpaceId,
      },
      { onError: fail, onSuccess: onClose },
    )
  }

  const runTransfer = (operation: 'move' | 'copy') => {
    if (!target) return
    transferPages.mutate(
      { operation, pageIds: remaining.map((page) => page.id), sourceSpaceId, target },
      { onError: fail, onSuccess: onClose },
    )
  }


  return (
    <Dialog
      onClose={onClose}
      open={open}
      title={moveToDialogTitle({ count: remaining.length, crossRoot, title: remaining[0]?.title })}
    >
      <div className="grid gap-3">
        <KnowledgeFolderPicker roots={destinations} expanded={expanded} onExpand={setExpanded} target={target}
          current={{ spaceId: sourceSpaceId, parentPageId: currentParentPageId }}
          blocked={(spaceId, pageId) => blocked(spaceId)(pageId)}
          onSelect={(next) => { setRefusal(null); setTarget(next) }} disabled={pending} />

        {crossRoot && destination ? (
          <TransferConsequenceLines
            count={remaining.length}
            destination={destination}
            sharesEnding={sharesEnding}
          />
        ) : null}

        {completedIds.length > 0 ? <p className="text-sm text-[color:var(--tx2)]" role="status">
          {t('bulk.moveRemaining', { count: completedIds.length })}
        </p> : null}
        {refusal ? (
          <FormActions>
            <span
              className="min-w-0 flex-1 text-xs text-[color:var(--danger-text)]"
              data-transfer-refusal
            >
              {transferRefusalSentence(refusal.code, refusal.message)}
            </span>
            <button
              className="admin-button admin-button-secondary"
              onClick={() => setRefusal(null)}
              type="button"
            >
              OK
            </button>
          </FormActions>
        ) : (
          <FormActions>
            <button
              className="admin-button admin-button-secondary"
              onClick={onClose}
              type="button"
            >
              {t('cancel')}
            </button>
            {crossRoot ? (
              <>
                <button
                  className="admin-button admin-button-secondary"
                  disabled={pending}
                  onClick={() => runTransfer('copy')}
                  type="button"
                >
                  {t('copyHere')}
                </button>
                <button
                  className="admin-button admin-button-secondary"
                  disabled={pending}
                  onClick={() => runTransfer('move')}
                  type="button"
                >
                  {t('moveHere')}
                </button>
              </>
            ) : (
              <button
                className="admin-button admin-button-primary"
                disabled={!sameRootMoveReady || pending}
                onClick={runMove}
                type="button"
              >
                {t('move')}
              </button>
            )}
          </FormActions>
        )}
      </div>
    </Dialog>
  )
}
