import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { PgRealtimeTransport } from '@nessie/runtime'
import type { LiveDraftMode, PackageDelta } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { openDesignDraft } from '../pa-tools/design-draft.js'
import type { DocumentStreamRecorder } from './document-stream.js'
import { DRAFT_SOURCES, type DraftSource } from './page-draft-source.js'
import { openPageDraftWriter, type PageDraftWriter } from './page-draft-writer.js'

type ContextFor = (toolName: string, toolCallId: string) => BuiltinToolRuntimeContext
type ToolCallDelta = Parameters<DocumentStreamRecorder['handleToolCallDelta']>[0]

/**
 * Shows a design while its tool call is still being written.
 *
 * The call's page is opened with the tool's own checks before anything leaves
 * this process: a turn that may not save into the page previews nothing in it.
 * The tool remains the only writer; this only tells the page how a call ended.
 *
 * docs/standards/design-studio.md, "The page's live draft"
 */
export type PageDraftRecorder = Pick<DocumentStreamRecorder, 'beginInvocation' | 'handleToolCallDelta' | 'close'> & {
  /**
   * The page this turn was sent from. Some models write the text first and the
   * page it is for last: until they name one, the change is shown here.
   */
  about: (pageId: string) => void
  /** The run's tools exist from here on, and a draft is admitted the way they are. */
  bind: (contextFor: ContextFor) => void
  /** Whether this run has saved a design. */
  hasSaved: () => boolean
  /** The call was refused for a slip in what it wrote. Its text is kept for the correction. */
  keep: (pageId: string, delta: PackageDelta) => void
  /** What refused calls of this run wrote for the page at this revision. */
  kept: (pageId: string, revision: number | undefined) => PackageDelta['operations'] | null
  /** The call saved its text as `revision`. */
  saved: (toolCallId: string | null, revision: string) => Promise<void>
  /**
   * The call is over. What it drew and did not save stays on the page until the
   * correction is being written, and goes with the run that brings none.
   */
  settle: (toolCallId: string | null) => void
}

type TrackedCall = {
  ended: boolean
  id: string
  /** Refused, and shown until its correction is. */
  held: boolean
  opening: Promise<PageDraftWriter | null> | null
  /** The page it is shown in. */
  pageId: string | null
  source: DraftSource
  toolName: string
  writer: PageDraftWriter | null
}

export const createPageDraftRecorder = (input: {
  prisma: PrismaClient
  realtimeTransport: Pick<PgRealtimeTransport, 'publishDocumentEphemeral'>
  runId: string
}, openDraft: typeof openDesignDraft = openDesignDraft): PageDraftRecorder => {
  let contextFor: ContextFor | null = null
  let turnPage: string | null = null
  let invocation: string | null = null
  let calls: { index: number; call: TrackedCall }[] = []
  let savedOnce = false
  const refused = new Map<string, PackageDelta>()

  const open = async (call: TrackedCall, target: { pageId: string; mode: LiveDraftMode }) => {
    if (!contextFor) return null
    try {
      const draft = await openDraft(contextFor(call.toolName, call.id), call.toolName, target)
      if (!draft || call.ended) return null
      const writer = await openPageDraftWriter({
        draftId: randomUUID(), files: draft.files, mode: target.mode, organizationId: draft.organizationId,
        pageId: target.pageId, prisma: input.prisma, runId: input.runId,
        publish: (event) => input.realtimeTransport.publishDocumentEphemeral(
          target.pageId, draft.organizationId, 'page.draft', event),
      })
      // The correction is on the page now, so what it corrects can go. One that is still opening
      // may be waiting to do the same, and goes with the save or the run.
      await endAll((earlier) => earlier.held && earlier.writer !== null && earlier !== call)
      return writer
    } catch {
      // The tool meets the same refusal and tells the model. There is nothing to preview.
      return null
    }
  }

  const end = async (call: TrackedCall | undefined, revision: string | null): Promise<void> => {
    if (!call || call.ended) return
    const writer = await call.opening
    if (call.ended) return
    call.ended = true
    await writer?.end(revision)
  }
  const callOf = (id: string | null) => id ? calls.find(({ call }) => call.id === id)?.call : undefined
  const endAll = async (which: (call: TrackedCall) => boolean = () => true): Promise<void> => {
    const outstanding = calls.filter(({ call }) => which(call))
    calls = calls.filter(({ call }) => !which(call))
    await Promise.all(outstanding.map(({ call }) => end(call, null)))
  }

  return {
    about: (pageId) => { turnPage = pageId },
    bind: (next) => { contextFor = next },
    beginInvocation: (next) => {
      // Whatever the previous attempt was still writing is no longer the call that runs.
      if (invocation !== next) void endAll((call) => !call.held)
      invocation = next
    },
    handleToolCallDelta: ({ id, index, text, toolName }: ToolCallDelta) => {
      const createSource = Object.hasOwn(DRAFT_SOURCES, toolName) ? DRAFT_SOURCES[toolName] : undefined
      if (!createSource) return
      let call = calls.find((candidate) => candidate.index === index && !candidate.call.held)?.call
      if (!call) {
        call = { ended: false, held: false, id, opening: null, pageId: null, source: createSource(), toolName,
          writer: null }
        calls.push({ index, call })
      }
      // The id can arrive on a later fragment than the first.
      call.id ||= id
      if (call.ended) return
      call.source.push(text)
      if (call.source.failed()) return void end(call, null)
      const target = call.source.target()
      // Shown in the page the turn is about, and now it names another.
      if (call.pageId && target?.pageId && target.pageId !== call.pageId) return void end(call, null)
      if (call.writer) return call.writer.add(call.source.read(call.writer.files))
      const pageId = target?.pageId ?? turnPage
      if (call.opening || !call.id || !target || !pageId) return
      const tracked = call
      call.pageId = pageId
      call.opening = open(call, { mode: target.mode, pageId }).then((writer) => {
        tracked.writer = writer
        // What was written while the page was being opened goes out first.
        if (writer && !tracked.source.failed()) writer.add(tracked.source.read(writer.files))
        return writer
      })
    },
    hasSaved: () => savedOnce,
    keep: (pageId, delta) => { refused.set(pageId, delta) },
    kept: (pageId, revision) => {
      const delta = refused.get(pageId)
      return delta?.revision === revision ? delta!.operations : null
    },
    saved: async (toolCallId, revision) => {
      savedOnce = true
      await end(callOf(toolCallId), revision)
      // A correction that was not shown while it was written leaves the refused drawing behind.
      await endAll((call) => call.held)
    },
    settle: (toolCallId) => {
      const call = callOf(toolCallId)
      if (call && !call.ended) call.held = true
    },
    close: () => endAll(),
  }
}

/** One recorder for the run: whatever settles its composed documents settles its page drafts too. */
export const withPageDrafts = (
  documents: DocumentStreamRecorder, drafts: PageDraftRecorder,
): DocumentStreamRecorder => ({
  ...documents,
  beginInvocation: (invocationId) => {
    documents.beginInvocation(invocationId)
    drafts.beginInvocation(invocationId)
  },
  handleToolCallDelta: (event) => {
    documents.handleToolCallDelta(event)
    drafts.handleToolCallDelta(event)
  },
  finalizeOutstanding: async (reason) => {
    await documents.finalizeOutstanding(reason)
    await drafts.close()
  },
  close: async () => {
    await documents.close()
    await drafts.close()
  },
})
