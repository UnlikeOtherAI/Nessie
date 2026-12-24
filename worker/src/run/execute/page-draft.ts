import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { PgRealtimeTransport } from '@nessie/runtime'
import type { PackageDelta } from '@nessie/schemas'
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
 * docs/standards/live-document-streaming.md, "The page's live draft"
 */
export type PageDraftRecorder = Pick<DocumentStreamRecorder, 'beginInvocation' | 'handleToolCallDelta' | 'close'> & {
  /** The run's tools exist from here on, and a draft is admitted the way they are. */
  bind: (contextFor: ContextFor) => void
  /** Whether this run has saved a design. */
  hasSaved: () => boolean
  /**
   * The call was refused for a slip in what it wrote. Its text is kept for the
   * correction, and its drawing stays on the page until that is being written.
   */
  keep: (toolCallId: string | null, pageId: string, delta: PackageDelta) => void
  /** What refused calls of this run wrote for the page at this revision. */
  kept: (pageId: string, revision: number | undefined) => PackageDelta['operations'] | null
  /** The call saved its text as `revision`. */
  saved: (toolCallId: string | null, revision: string) => Promise<void>
  /** The call is over. A draft it did not save goes from the page. */
  settle: (toolCallId: string | null) => Promise<void>
}

type TrackedCall = {
  ended: boolean
  id: string
  /** Refused, and shown until its correction is. */
  kept: boolean
  opening: Promise<PageDraftWriter | null> | null
  source: DraftSource
  toolName: string
  writer: PageDraftWriter | null
}

export const createPageDraftRecorder = (input: {
  prisma: PrismaClient
  realtimeTransport: Pick<PgRealtimeTransport, 'publishDocumentEphemeral'>
  runId: string
}): PageDraftRecorder => {
  let contextFor: ContextFor | null = null
  let invocation: string | null = null
  let calls: { index: number; call: TrackedCall }[] = []
  let savedOnce = false
  const refused = new Map<string, PackageDelta>()

  const open = async (call: TrackedCall): Promise<PageDraftWriter | null> => {
    const target = call.source.target()
    if (!target || !contextFor) return null
    try {
      const draft = await openDesignDraft(contextFor(call.toolName, call.id), call.toolName, target)
      if (!draft || call.ended) return null
      const writer = await openPageDraftWriter({
        draftId: randomUUID(), files: draft.files, mode: target.mode, organizationId: draft.organizationId,
        pageId: target.pageId, prisma: input.prisma, runId: input.runId,
        publish: (event) => input.realtimeTransport.publishDocumentEphemeral(
          target.pageId, draft.organizationId, 'page.draft', event),
      })
      // The correction is on the page now, so what it corrects can go.
      await endAll((earlier) => earlier.kept)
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
    bind: (next) => { contextFor = next },
    beginInvocation: (next) => {
      // Whatever the previous attempt was still writing is no longer the call that runs.
      if (invocation !== next) void endAll((call) => !call.kept)
      invocation = next
    },
    handleToolCallDelta: ({ id, index, text, toolName }: ToolCallDelta) => {
      const createSource = Object.hasOwn(DRAFT_SOURCES, toolName) ? DRAFT_SOURCES[toolName] : undefined
      if (!createSource) return
      let call = calls.find((candidate) => candidate.index === index && !candidate.call.kept)?.call
      if (!call) {
        call = { ended: false, id, kept: false, opening: null, source: createSource(), toolName, writer: null }
        calls.push({ index, call })
      }
      // The id can arrive on a later fragment than the first.
      call.id ||= id
      if (call.ended) return
      call.source.push(text)
      if (call.source.failed()) return void end(call, null)
      if (call.writer) return call.writer.add(call.source.read(call.writer.files))
      if (call.opening || !call.id || !call.source.target()) return
      const tracked = call
      call.opening = open(call).then((writer) => {
        tracked.writer = writer
        // What was written while the page was being opened goes out first.
        if (writer && !tracked.source.failed()) writer.add(tracked.source.read(writer.files))
        return writer
      })
    },
    hasSaved: () => savedOnce,
    keep: (toolCallId, pageId, delta) => {
      refused.set(pageId, delta)
      const call = callOf(toolCallId)
      if (call) call.kept = true
    },
    kept: (pageId, revision) => {
      const delta = refused.get(pageId)
      return delta?.revision === revision ? delta!.operations : null
    },
    saved: (toolCallId, revision) => {
      savedOnce = true
      return end(callOf(toolCallId), revision)
    },
    settle: async (toolCallId) => {
      const call = callOf(toolCallId)
      if (!call?.kept) await end(call, null)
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
