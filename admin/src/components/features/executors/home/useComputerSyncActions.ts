import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  isStaleFolderSyncRefusal, useFolderSyncActions, useLocateSyncedDocument,
} from '../../../../facades/executors/folder-sync'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { claimError } from '../../../../lib/claimed-errors'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useOpenDocument } from '../../knowledge/useOpenDocument'
import type { ComputerSyncActions } from './computer-page-model'

/**
 * What the computer page's Sync tab asks for, done through the folder-sync
 * routes, with the one line that says how the last change went. A change the
 * screen was out of date for says so plainly; the screen has already been
 * read again, so the next press acts on what the person now sees. Opening a
 * conflicted document reads where it lives first, so the desktop app can open
 * it in its own window, and goes through the Documents link where it cannot.
 */
export const useComputerSyncActions = (executorId: string) => {
  const { t } = useTranslation('computerPage')
  const locate = useLocateSyncedDocument()
  const navigate = useOpenRoute()
  const openDocument = useOpenDocument()
  const sync = useFolderSyncActions(executorId)
  const [error, setError] = useState<string | null>(null)
  const run = (work: () => Promise<unknown>) => {
    setError(null)
    work().catch((cause: unknown) => {
      // Said once, on the page's own error line, rather than also as a toast.
      claimError(cause)
      setError(isStaleFolderSyncRefusal(cause) ? t('sync.errors.stale') : formErrorMessage(cause, t('sync.errors.change')))
    })
  }
  const actions: ComputerSyncActions = {
    onAllow: (includeSensitive) => run(() => sync.confirm.mutateAsync(includeSensitive)),
    onHeldDeletes: (batchId, decision) => run(() => sync.heldDeletes.mutateAsync({ batchId, decision })),
    onOpenDocument: (pageId) => run(async () => {
      const inPlace = (spaceId?: string) => void navigate(spaceId
        ? `/knowledge-base?spaceId=${encodeURIComponent(spaceId)}&pageId=${encodeURIComponent(pageId)}`
        : `/knowledge-base?pageId=${encodeURIComponent(pageId)}`)
      const page = await locate(pageId)
      if (page) openDocument(page, () => inPlace(page.spaceId))
      else inPlace()
    }),
    onResolve: (conflict, resolution) => run(() => sync.resolve.mutateAsync({
      conflictId: conflict.id, expectedOccurredAt: conflict.occurredAt, resolution,
    })),
    onTransition: (change) => run(() => sync.transition.mutateAsync(change)),
    pending: sync.pending,
  }
  return { actions, error }
}
