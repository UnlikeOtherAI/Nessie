import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { type SpreadsheetIntent } from '@nessie/schemas'
import { knowledgeKeys } from '../../../../../facades/knowledge/keys'
import type { KnowledgeVersionRecord } from '../../../../../facades/knowledge/hooks'
import { useDocumentLiveLane } from '../../../../../facades/knowledge/presence-lane'
import {
  submitSpreadsheetBatch,
  useSpreadsheetOpsFetcher,
} from '../../../../../facades/knowledge/spreadsheet-live'
import {
  useCollaborationPresence,
  type CollaborationPresence,
} from '../../../../shared/presence/useCollaborationPresence'
import { usePanePresent } from '../../../../shared/presence/usePanePresent'
import type { CollabDetail, CollabLocation } from '@nessie/schemas'
import { clipDraft } from '../../../../../lib/collaboration-presence/store'
import { useApiClient } from '../../../../../providers/ApiClientProvider'
import type { SpreadsheetVersionSavedNotice } from '../SpreadsheetVersionSavedNotice'
import type { WorkbookSession } from '../WorkbookHost'
import type { BridgeFlush, PresenceFrame } from '../spreadsheet-model-bridge'
import { applyIntents } from './apply-intent'
import {
  createSpreadsheetSync,
  type LiveStatus,
  type SpreadsheetSync,
  type SyncState,
} from './sync-engine'

/**
 * Everything the live spreadsheet pane needs, in one hook: the lane, the
 * ordering machine, the notices, and the pane's place for the shared
 * presence layer.
 *
 * The division of labour is deliberate and is what keeps the rules testable.
 * `sync-engine.ts` decides *what* to do with a batch and has no `fetch`, no
 * React and no engine in it. `spreadsheet-live.ts` is the ops wire and
 * `presence-lane.ts` the lane. `useCollaborationPresence` owns who is here —
 * this hook only tells it where *this* pane is (the selected cells and the
 * draft being typed) and hands it the lane's `collab.*` events. `WorkbookSession`
 * is the engine. This file is the only place all of them meet, and it is
 * mostly plumbing — which is the point: a rule that lives here is a rule
 * nothing can test.
 *
 * docs/standards/collaboration-presence.md
 */

const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    // A uuid shape, for an environment without the Web Crypto API (the unit
    // suite's jsdom). `clientOpId` is a uuid in the wire contract.
    : '00000000-0000-4000-8000-000000000000'.replace(/0/g, () =>
        Math.floor(Math.random() * 16).toString(16))

/** What the flush handler does with the diffs the bridge just drained. */
type FlushMode = 'normal' | 'discard' | 'capture'

export type SpreadsheetLive = {
  liveStatus: LiveStatus
  /** The shared presence layer: the strip reads it, the overlay reads `frames`. */
  presence: CollaborationPresence
  conflictNotice: string | null
  dismissConflictNotice: () => void
  liveError: string | null
  dismissLiveError: () => void
  engineMigrating: boolean
  versionNotice: SpreadsheetVersionSavedNotice | null
  /** Wired into the pane's seams. */
  onFlush: (flush: BridgeFlush) => void
  onPresence: (frame: PresenceFrame) => void
  onSession: (session: WorkbookSession | null) => void
  /** The pane's own draft observer feeds this. */
  onDraft: (text: string | null) => void
  /** Unacknowledged batches, for the e2e run and the "saving" affordance. */
  unsent: number
  /**
   * Bumped whenever the model changed under the layers drawn over the canvas,
   * so they re-measure instead of going stale. It is `appliedSeq` itself: a
   * structural batch is exactly what moves a cell, and a batch is exactly what
   * advances the seq.
   */
  revision: number
}

type OwnPlace = { location: Pick<CollabLocation, 'mode' | 'anchor'>; detail: CollabDetail }

export const useSpreadsheetLive = (input: {
  canWrite: boolean
  pageId?: string
  /** The pane's widget host: only a pane on screen announces a place. */
  element: HTMLElement | null
}): SpreadsheetLive => {
  const { canWrite, pageId } = input
  const present = usePanePresent(input.element)
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const fetchOps = useSpreadsheetOpsFetcher(pageId)

  const sessionRef = useRef<WorkbookSession | null>(null)
  const syncRef = useRef<SpreadsheetSync | null>(null)
  const flushMode = useRef<FlushMode>('normal')
  const captured = useRef<Uint8Array | null>(null)
  const draftRef = useRef<{ r: number; c: number; text: string } | null>(null)

  const [state, setState] = useState<SyncState>({
    appliedSeq: 0,
    unsent: 0,
    status: 'connecting',
    notice: null,
    error: null,
    engineMigrating: false,
  })
  const [versionNotice, setVersionNotice] = useState<SpreadsheetVersionSavedNotice | null>(null)

  // ── This pane's place ─────────────────────────────────────────────────────
  // The selected cells and the draft, as the shared layer's `location` and
  // `detail`; the layer throttles, heartbeats and re-announces on its own.
  const [place, setPlace] = useState<OwnPlace | null>(null)
  const announce = useCallback((): void => {
    const session = sessionRef.current
    if (!session) return
    const view = session.model.getSelectedView()
    setPlace({
      location: {
        mode: canWrite ? 'editing' : 'viewing',
        anchor: {
          kind: 'cells',
          sheet: view.sheet,
          selection: {
            r0: Math.min(view.range[0], view.range[2]),
            c0: Math.min(view.range[1], view.range[3]),
            r1: Math.max(view.range[0], view.range[2]),
            c1: Math.max(view.range[1], view.range[3]),
          },
          cursor: { r: view.row, c: view.column },
        },
      },
      // A reader's draft is refused by the server, and rightly: a pane that
      // cannot write has nothing to show anybody typing.
      detail: { surface: 'spreadsheet', draft: canWrite ? draftRef.current : null },
    })
  }, [canWrite])

  const presence = useCollaborationPresence({
    canWrite,
    lane: 'external',
    laneStatus: state.status,
    // A navigation stage's retained copy, or a covered layer, is not where
    // the person is: it would announce them a second time ("2 tabs").
    location: present ? place?.location ?? null : null,
    resourceId: pageId,
    surface: 'spreadsheet',
    ...(place ? { detail: place.detail } : {}),
  })
  const { clientId, feed, rejoin } = presence

  // ── The ordering machine ──────────────────────────────────────────────────
  const rebootstrap = useCallback(() => {
    if (!pageId) return
    void queryClient.resetQueries({ queryKey: knowledgeKeys.spreadsheet(pageId) })
  }, [pageId, queryClient])

  const onSession = useCallback((session: WorkbookSession | null) => {
    sessionRef.current = session
    syncRef.current?.dispose()
    syncRef.current = null
    if (!session || !pageId) return

    syncRef.current = createSpreadsheetSync(
      {
        applyExternal: (diffs) => session.applyExternal(diffs),
        redraw: () => session.redraw(),
        fetchOps,
        submit: (batch) => submitSpreadsheetBatch(apiClient, pageId, batch),
        // Rule 4 (a): undo the pending batches and throw the undo's own diffs
        // away. `flushNow` drains the queue; the mode is what drops it.
        rollback: (count) => {
          if (count <= 0) return
          flushMode.current = 'discard'
          try {
            session.model.pauseEvaluation()
            for (let index = 0; index < count; index += 1) session.model.undo()
            session.model.resumeEvaluation()
            session.model.evaluate()
            session.flushNow()
          } finally {
            flushMode.current = 'normal'
          }
        },
        // Rule 4 (c)+(d): re-issue the shifted intents as genuine engine calls,
        // then take the diffs they produced. They are recorded by the bridge
        // like any other edit, which is what makes the replacement batch a
        // real batch rather than a re-labelled copy of the refused one.
        replay: (intents: SpreadsheetIntent[]) => {
          flushMode.current = 'capture'
          captured.current = null
          try {
            session.model.pauseEvaluation()
            applyIntents(session.model as never, intents)
            session.model.resumeEvaluation()
            session.model.evaluate()
            session.flushNow()
          } finally {
            flushMode.current = 'normal'
          }
          session.redraw()
          return captured.current
        },
        rebootstrap,
        onState: setState,
        onSafetyNetVersion: (versionId) => {
          void noticeForSnapshot(queryClient, pageId, versionId).then(setVersionNotice)
        },
        newOpId: newId,
      },
      session.appliedSeq,
    )
    // The bootstrap stopped at the first gap it could not inline; those seqs
    // are fetched before anything else happens.
    if (session.missingSeqs.length > 0) void syncRef.current.resume()
    announce()
    // `fetchOps` and `apiClient` are stable refs; `announce` closes over a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiClient, fetchOps, pageId, queryClient, rebootstrap])

  const onFlush = useCallback((flush: BridgeFlush) => {
    if (flushMode.current === 'discard') return
    if (flushMode.current === 'capture') { captured.current = flush.diffs; return }
    const session = sessionRef.current
    syncRef.current?.enqueue({
      diffs: flush.diffs,
      intents: flush.intents,
      // A call the contract has no intent shape for still ships its diffs; it
      // simply cannot be replayed, and a structural refusal has to say so.
      unrebasableCalls: Math.max(0, flush.calls.length - flush.intents.length),
      sheet: session ? session.model.getSelectedView().sheet : 0,
    })
  }, [])

  const onPresence = useCallback((_frame: PresenceFrame) => {
    // The bridge's frame carries the same view this reads off the model, but
    // the draft does not go through the bridge — so one builder, always.
    announce()
  }, [announce])

  const onDraft = useCallback((text: string | null) => {
    const session = sessionRef.current
    if (!session) return
    if (text === null) {
      if (!draftRef.current) return
      draftRef.current = null
    } else {
      const view = session.model.getSelectedView()
      draftRef.current = { r: view.row, c: view.column, text: clipDraft(text) }
    }
    // The clearing frame rides the same path as the draft, so a commit and
    // the batch that follows it cannot arrive out of order.
    announce()
  }, [announce])

  // ── The lane ──────────────────────────────────────────────────────────────
  useDocumentLiveLane({
    clientId,
    enabled: Boolean(pageId),
    onClose: () => { syncRef.current?.suspend() },
    onOpen: () => { void syncRef.current?.resume(); rejoin() },
    onEvent: (event) => {
      switch (event.event) {
        case 'sheet.ops':
          syncRef.current?.receive(event.data)
          break
        case 'sheet.snapshot':
          // A version list is the only page-level thing a batch can change, and
          // it changes only here: invalidating per batch would refetch the list
          // on every keystroke somebody else makes.
          void queryClient.invalidateQueries({ queryKey: knowledgeKeys.versions(pageId) })
          void noticeForSnapshot(queryClient, pageId, event.data.versionId).then(setVersionNotice)
          break
        case 'sheet.closed':
          rebootstrap()
          break
        default:
          // Presence, in its new and its one-release-old spelling.
          feed(event)
      }
    },
    ...(pageId ? { pageId } : {}),
  })

  useEffect(() => () => {
    syncRef.current?.dispose()
    syncRef.current = null
  }, [])

  return useMemo(() => ({
    conflictNotice: state.notice,
    dismissConflictNotice: () => syncRef.current?.dismissNotice(),
    dismissLiveError: () => syncRef.current?.dismissError(),
    engineMigrating: state.engineMigrating,
    liveError: state.error,
    liveStatus: state.status,
    onDraft,
    onFlush,
    onPresence,
    onSession,
    presence,
    revision: state.appliedSeq,
    unsent: state.unsent,
    versionNotice,
  }), [onDraft, onFlush, onPresence, onSession, presence, state, versionNotice])
}

/**
 * The "Saved a version before … — Restore" line, for a snapshot somebody
 * *else* triggered.
 *
 * `sheet.snapshot` carries only `{versionId, seq}`, so what the snapshot was
 * taken *before* has to come from the version row — which is where the write
 * door already wrote it, as `before: delete rows 2-4`. Only a pre-destructive
 * snapshot earns the notice: an idle or compaction snapshot is bookkeeping and
 * nobody needs to be told about it.
 */
const noticeForSnapshot = async (
  queryClient: ReturnType<typeof useQueryClient>,
  pageId: string | undefined,
  versionId: string,
): Promise<SpreadsheetVersionSavedNotice | null> => {
  if (!pageId) return null
  await queryClient.refetchQueries({ queryKey: knowledgeKeys.versions(pageId) })
  const versions = queryClient.getQueryData<KnowledgeVersionRecord[]>(
    knowledgeKeys.versions(pageId),
  )
  const version = versions?.find((entry) => entry.id === versionId)
  const comment = version?.changeComment ?? ''
  if (!version || !comment.startsWith('before: ')) return null
  return {
    action: comment.slice('before: '.length),
    versionId: version.id,
    versionNumber: version.versionNumber,
  }
}
