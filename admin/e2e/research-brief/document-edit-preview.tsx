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
const baseMarkdown = finalMarkdown.replace('12 October', 'Pending').replace('**Status legend:** Ready', '**Status legend:** Waiting')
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
    let markdown = baseMarkdown
    let saved = false
    let release: ((value: DocumentStreamDetailResponse) => void) | undefined
    const client = {
      get: async <TData,>(path: string): Promise<TData> => {
        if (path.includes('/document-streams/')) {
          calls += 1
          if (calls === 1) {
            return new Promise<DocumentStreamDetailResponse>((resolve) => { release = resolve }) as Promise<TData>
          }
          return detail(markdown, saved) as TData
        }
        if (path.includes('/knowledge-base/spaces')) return {
          items: [], meta: { hasMore: false, limit: 100, nextCursor: null, prevCursor: null, total: 0 },
        } as TData
        throw new Error(`Unexpected read: ${path}`)
      },
    } as ApiClient
    return { client, query: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
      update: (value: string, complete = false) => { markdown = value; saved = complete },
      finishRead: () => release?.(detail(markdown)), calls: () => calls }
  })
  return (
    <QueryClientProvider client={fixture.query}>
      <ApiClientProvider client={fixture.client}>
        <Editing calls={fixture.calls} finishRead={fixture.finishRead} update={fixture.update} />
      </ApiClientProvider>
    </QueryClientProvider>
  )
}

const Editing = ({ calls, finishRead, update }: {
  calls: () => number
  finishRead: () => void
  update: (markdown: string, saved?: boolean) => void
}) => {
  const controller = useDocumentStreams(threadId)
  const [visible, setVisible] = useState(true)
  useEffect(() => {
    Object.assign(window, { __documentEdit: {
      calls,
      start: () => controller.handleDocumentFrame('stream.document.start', { mode: 'edit', runId, sessionId }),
      firstEdit: () => {
        const offset = baseMarkdown.indexOf('Pending')
        update(baseMarkdown.replace('Pending', '12 October'))
        controller.handleDocumentFrame('stream.document.edit', { sessionId, editIndex: 0, offset, removeLength: 7 })
        controller.handleDocumentFrame('stream.document.delta', { sessionId, content: '12 October', offset, seq: 1 })
        finishRead()
      },
      secondEdit: () => {
        const offset = baseMarkdown.replace('Pending', '12 October').indexOf('Waiting')
        update(finalMarkdown)
        controller.handleDocumentFrame('stream.document.edit', { sessionId, editIndex: 1, offset, removeLength: 7 })
        controller.handleDocumentFrame('stream.document.delta', { sessionId, content: 'Ready', offset, seq: 2 })
      },
      finish: () => {
        update(finalMarkdown, true)
        controller.handleDocumentFrame('stream.document.done', {
          sessionId, chars: finalMarkdown.length, pageId: sessionId, published: true, spaceId: runId, versionNumber: 2,
        })
      },
    } })
  }, [calls, controller.handleDocumentFrame, finishRead, update])
  const entry = controller.documentSessions[0]
  return entry && visible ? (
    <DocumentStreamDialog
      entry={entry} onHide={() => setVisible(false)} store={controller.documentStore} threadId={threadId}
    />
  ) : <span data-testid="document-edit-ready" />
}
