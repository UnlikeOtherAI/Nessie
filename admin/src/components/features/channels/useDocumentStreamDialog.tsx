import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { useCancelRun } from '../../../facades/runs/hooks'
import type { DocumentStreamStore } from '../../../facades/threads/document-stream-store'
import {
  isDocumentStreamActive,
  type DocumentStreamEntry,
} from '../../../facades/threads/document-stream-entries'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import { useLeaveGuard } from '../../../providers/useLeaveGuard'
import { DocumentStreamChip } from './DocumentStreamChip'
import { DocumentStreamLeaveConfirm } from './DocumentStreamLeaveConfirm'

// The popup's code (the progressive markdown, the cursor follower, the
// destination picker) stays out of the conversation's own download
// (docs/standards/admin/first-load.md). Nothing is lost while it arrives: the
// store holds every byte whether or not anything paints it, and the popup
// starts from the store's current text when it mounts.
const DocumentStreamDialog = lazyDoorway(() =>
  import('./DocumentStreamDialog').then((module) => module.DocumentStreamDialog))

/** Mounted for exactly as long as the popup's code is still arriving. */
const PopupArriving = ({ onChange }: { onChange: (arriving: boolean) => void }) => {
  // Before paint, so the chip never leaves the feed for a frame.
  useLayoutEffect(() => {
    onChange(true)
    return () => onChange(false)
  }, [onChange])
  return null
}

/**
 * Owns the popup for a feed, mirroring `useThoughtProcessDialog`'s seam so the
 * channel feed and the reply panel share one implementation.
 *
 * A session opens its popup once, by itself, the moment it announces itself.
 * After that the reader is in charge: hiding it leaves a chip and never
 * re-opens it, because a popup that keeps reappearing is a popup you cannot
 * read past.
 *
 * It also owns the leave guard, because the question is "is anything still
 * being written *here*" — every session of this thread, open popup or minimized
 * chip — not "is the popup open".
 */
export const useDocumentStreamDialog = (
  documentSessions: DocumentStreamEntry[],
  store: DocumentStreamStore,
  threadId?: string,
  /** A run is working in this feed, which is the only time a document can start. */
  runWorking = false,
) => {
  const [openSessionId, setOpenSessionId] = useState<string | null>(null)
  const [popupArriving, setPopupArriving] = useState(false)
  const offeredRef = useRef(new Set<string>())
  const cancelRun = useCancelRun()

  const writing = documentSessions.filter(isDocumentStreamActive)
  const blocker = useLeaveGuard(writing.length > 0)

  // A new document opens its popup by itself, with no press to load the code
  // from. It starts loading when a run begins working here, ahead of anything
  // the run may write, and at the latest with the first session a feed holds
  // (whose chip opens on a press).
  const popupMayOpen = runWorking || documentSessions.length > 0
  useEffect(() => {
    if (popupMayOpen) DocumentStreamDialog.preload()
  }, [popupMayOpen])

  useEffect(() => {
    offeredRef.current = new Set<string>()
    setOpenSessionId(null)
  }, [threadId])

  useEffect(() => {
    const fresh = documentSessions.filter(
      (session) => !offeredRef.current.has(session.sessionId),
    )
    if (fresh.length === 0) {
      return
    }
    for (const session of fresh) {
      offeredRef.current.add(session.sessionId)
    }
    const newest = [...fresh].reverse().find((session) => isDocumentStreamActive(session))
    if (newest) {
      setOpenSessionId(newest.sessionId)
    }
  }, [documentSessions])

  const openSession = useCallback((sessionId: string) => {
    offeredRef.current.add(sessionId)
    setOpenSessionId(sessionId)
  }, [])

  const entry =
    documentSessions.find((session) => session.sessionId === openSessionId) ?? null

  return {
    // The open session's chip stays until its popup is on screen, so the
    // document is always shown in one of its two forms.
    chips: documentSessions
      .filter((session) => popupArriving || session.sessionId !== openSessionId)
      .map((session) => (
        <DocumentStreamChip
          entry={session}
          key={session.sessionId}
          store={store}
          onOpen={openSession}
        />
      )),
    dialog: (
      <>
        {entry ? (
          <Suspense fallback={<PopupArriving onChange={setPopupArriving} />}>
            <DocumentStreamDialog
              entry={entry}
              store={store}
              threadId={threadId}
              onHide={() => setOpenSessionId(null)}
            />
          </Suspense>
        ) : null}
        {blocker.state === 'blocked' ? (
          <DocumentStreamLeaveConfirm
            mode="navigate"
            stopPending={cancelRun.isPending}
            title={writing[0]?.title ?? null}
            onCancel={() => blocker.reset()}
            onProceed={() => blocker.proceed()}
            onStop={() => {
              // Every document still being written here — leaving with one of
              // several stopped would be the worst of both answers.
              for (const session of writing) {
                cancelRun.mutate(session.runId)
              }
              blocker.proceed()
            }}
          />
        ) : null}
      </>
    ),
    openSession,
  }
}
