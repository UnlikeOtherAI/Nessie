import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { DocumentStreamDetailResponse } from '@nessie/schemas'
import { useEffect, useState } from 'react'
import { DocumentStreamDialog } from '../../src/components/features/channels/DocumentStreamDialog'
import { useDocumentStreams } from '../../src/facades/threads/document-stream'

const threadId = '40000000-0000-4000-8000-000000000001'
const sessionId = '40000000-0000-4000-8000-000000000002'
const runId = '40000000-0000-4000-8000-000000000003'
const finalMarkdown = '# Onboarding\n\n**Start date:** 12 October\n\n**Status legend:** Ready\n\n'
  + '| Task | Status |\n| --- | --- |\n| Welcome messages | Ready |'
const detail = (markdown: string, saved = false): DocumentStreamDetailResponse => ({
  lastSeq: 0, markdown, offset: markdown.length,
  session: {
    agentId: runId, chars: markdown.length, errorReason: null, pageId: saved ? sessionId : null,
    published: saved, runId, sessionId, startedAt: '2026-10-07T23:00:00.000Z',
    status: saved ? 'saved' : 'streaming', title: 'Onboarding.md', versionNumber: saved ? 2 : null,
    target: { parentPageId: null, parentTitle: null, spaceId: runId, spaceName: 'Documents' },
  },
})

/** The real controller and popup over delayed authorized REST fixtures, never provider execution. */
export const DocumentEditPreview = () => {
  const [fixture] = useState(() => {
    let calls = 0
    let release: ((value: DocumentStreamDetailResponse) => void) | undefined
    const client = {
      get: async <TData,>(path: string): Promise<TData> => {
        if (path.includes('/document-streams/')) {
          calls += 1
          if (calls === 1) return new Promise((resolve) => { release = resolve }) as Promise<TData>
          return detail(finalMarkdown, true) as TData
        }
        if (path.includes('/knowledge-base/spaces')) return {
          items: [], meta: { hasMore: false, limit: 100, nextCursor: null, prevCursor: null, total: 0 },
        } as TData
        throw new Error(`Unexpected read: ${path}`)
      },
    } as ApiClient
    return { client, query: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
      finishRead: () => release?.(detail('nothing ready yet****Start date:')), calls: () => calls }
  })
  return (
    <QueryClientProvider client={fixture.query}>
      <ApiClientProvider client={fixture.client}>
        <Editing calls={fixture.calls} finishRead={fixture.finishRead} />
      </ApiClientProvider>
    </QueryClientProvider>
  )
}

const Editing = ({ calls, finishRead }: { calls: () => number; finishRead: () => void }) => {
  const controller = useDocumentStreams(threadId)
  const [visible, setVisible] = useState(true)
  useEffect(() => {
    Object.assign(window, { __documentEdit: {
      calls,
      start: () => controller.handleDocumentFrame('stream.document.start', { mode: 'edit', runId, sessionId }),
      finish: () => {
        controller.handleDocumentFrame('stream.document.edit', { sessionId, editIndex: 0, offset: 0, removeLength: 5 })
        controller.handleDocumentFrame('stream.document.delta', { sessionId, content: 'Ready', offset: 0, seq: 1 })
        controller.handleDocumentFrame('stream.document.done', {
          sessionId, chars: finalMarkdown.length, pageId: sessionId, published: true, spaceId: runId, versionNumber: 2,
        })
        finishRead()
      },
    } })
  }, [calls, controller.handleDocumentFrame, finishRead])
  const entry = controller.documentSessions[0]
  return entry && visible ? (
    <DocumentStreamDialog
      entry={entry} onHide={() => setVisible(false)} store={controller.documentStore} threadId={threadId}
    />
  ) : <span data-testid="document-edit-ready" />
}
