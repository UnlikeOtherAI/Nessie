import assert from 'node:assert/strict'
import test from 'node:test'
import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { createChatSurface } from '@nessie/schemas'
import { resolveMessageSurface } from '../src/components/features/channels/resolve-message-surface'
import { MessageAttachments } from '../src/components/shared/MessageAttachments'
import type { AttachmentRecord } from '../src/lib/uploads'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { ToastProvider } from '../src/providers/ToastProvider'
import { WorkflowRunCard } from '../src/components/features/channels/WorkflowRunCard'
import { WebSearchResultsCard } from '../src/components/features/channels/WebSearchResultsCard'
import { MailSurfaceDoorwayChip } from '../src/components/features/channels/MailSurfaceDoorway'
import { AgentCardMessage } from '../src/components/features/channels/AgentCardMessage'
import { agentCardKeys } from '../src/facades/agent-cards/keys'
import { JSDOM } from 'jsdom'
import { installLoginRecoveryDom } from './support/login-recovery-dom'

async function withDom(run: (dom: JSDOM) => Promise<void>) {
  const dom = new JSDOM('<main></main>', { url: 'https://nessie.test/', pretendToBeVisual: true })
  const restore = installLoginRecoveryDom(dom)
  try { await run(dom) } finally { restore(); dom.window.close() }
}

const cardId = '77777777-7777-4777-8777-777777777777'
const attachmentId = '88888888-8888-4888-8888-888888888888'
const metadata = { agentCard: { schemaVersion: 1, cardId } }

const settle = () => new Promise<void>(resolve => setTimeout(resolve, 10))
function mount(container: HTMLElement, get: (path: string) => Promise<unknown>) {
  const root = createRoot(container)
  const queries = new QueryClient({ defaultOptions: { queries: {
    retry: false, gcTime: Infinity, staleTime: Infinity } } })
  const api = { get } as ApiClient
  return {
    queries,
    render: async (content: ReactNode) => {
      await act(async () => root.render(
        <QueryClientProvider client={queries}><ApiClientProvider client={api}><MemoryRouter>
          <AuthSessionContext.Provider value={{ token: null } as AuthSessionContextValue}>
            <ToastProvider>{content}</ToastProvider>
          </AuthSessionContext.Provider>
        </MemoryRouter></ApiClientProvider></QueryClientProvider>,
      ))
      await act(settle)
    },
    close: () => act(async () => root.unmount()),
  }
}

test('failed reads replace the live card with Retry; revoked reads discard the cached presenter', async () => {
  await withDom(async dom => {
    const container = dom.window.document.body
    let failure: number | undefined = 503
    const view = mount(container, async () => {
      if (failure) throw new ApiClientError('read failed', undefined, failure)
      return { cardId, action: 'respond', title: 'Review changes', status: 'open', actions: [
        { key: 'accept', label: 'Accept', submits: true, style: 'primary' },
      ], blocks: [], waitingFor: [] }
    })
    const refetch = async () => {
      await act(async () => { await view.queries.refetchQueries({ queryKey: agentCardKeys.card(cardId) }) })
      await act(settle)
    }
    const recover = async () => {
      const retry = container.querySelector<HTMLButtonElement>('[role="alert"] button')
      assert.equal(retry?.textContent, 'Retry')
      assert.doesNotMatch(container.textContent ?? '', /Review changes|Accept/)
      failure = undefined
      await act(async () => { retry!.click() })
      await act(settle)
      assert.match(container.textContent ?? '', /Review changes/)
      assert.ok(container.querySelector('[data-testid="agent-card-action-accept"]'))
    }
    try {
      await view.render(<AgentCardMessage metadata={metadata} />)
      await recover()
      failure = 503
      await refetch()
      await recover()
      failure = 403
      await refetch()
      assert.equal(view.queries.getQueryData(agentCardKeys.card(cardId)), null)
      assert.match(container.textContent ?? '', /This card is unavailable/)
      assert.equal(container.querySelector('button'), null)
    } finally { await view.close() }
  })
})

test('only the mounted voice component owns the transcript attachment', async () => {
  await withDom(async dom => {
    const container = dom.window.document.body
    const file = { id: attachmentId, filename: 'transcript.txt', kind: 'file',
      sizeBytes: '12', mime: 'text/plain' } as AttachmentRecord
    const view = mount(container, async () => [])
    const voice = { voiceCall: { voiceSessionId: cardId, durationMs: 500, turnCount: 2,
      compacted: false, transcriptAttachmentId: attachmentId } }
    const threadId = 'call-thread'
    const renderFiles = async (wire: unknown, payload: unknown = voice) => {
      const { voiceCall } = resolveMessageSurface(cardId, threadId, payload, wire)
      await view.render(<MessageAttachments attachments={[file]}
        omitAttachmentId={voiceCall?.transcriptAttachmentId} />)
      return container.querySelector('[data-testid="attachment-file-open"]')
    }
    try {
      assert.equal(await renderFiles(undefined), null)
      assert.equal(await renderFiles(createChatSurface(cardId, voice, threadId)), null)
      const malformed = { voiceCall: { ...voice.voiceCall, compacted: 'yes' } }
      assert.match((await renderFiles(createChatSurface(cardId, voice, threadId), malformed))?.textContent ?? '', /transcript.txt/)
      const restartOnly = createChatSurface(cardId, { runRestart: { runId: cardId, restartable: true } }, threadId)
      assert.ok(restartOnly)
      for (const wire of [
        { version: 'unsupported' },
        createChatSurface('wrong-message', voice, threadId),
        restartOnly,
      ]) {
        assert.match((await renderFiles(wire))?.textContent ?? '', /transcript.txt/)
      }
    } finally { await view.close() }
  })
})

test('a projected receipt opens workflow and search details without starting work or composing mail', async () => {
  await withDom(async dom => {
    const container = dom.window.document.body
    const reads: string[] = []
    const view = mount(container, async path => { reads.push(path); return [] })
    const workflowRun = { installationId: cardId, status: 'failed', workflowRunId: attachmentId }
    const webSearch = { schemaVersion: 1, query: 'release notes', provider: 'Search', page: 1, count: 1,
      hasMore: true, related: ['Earlier releases'], results: [{ position: 1, title: 'Notes', url: 'https://example.org/notes' }] }
    try {
      await view.render(<>
        <WorkflowRunCard metadata={{ workflowRun }} projectedReceipt />
        <WebSearchResultsCard metadata={{ webSearch }} projectedReceipt />
        <MailSurfaceDoorwayChip messageId={cardId} projectedReceipt metadata={{
          mailSurfaceDoorway: { source: 'gmail', accountId: 'account', mode: 'compose', draftId: 'draft' },
        }} />
      </>)
      assert.deepEqual(reads, [])
      assert.ok(container.querySelector('[data-testid="workflow-run-open"]'))
      assert.equal(container.querySelector('[data-testid="workflow-run-retry"]'), null)
      assert.equal(container.querySelector('[data-testid="web-search-card"] button'), null)
      assert.ok(container.querySelector('a[href="https://example.org/notes"]'))
      assert.equal(container.querySelector('[data-testid="mail-surface-doorway"]'), null)
      await view.render(<><WorkflowRunCard metadata={{ workflowRun }} />
        <WebSearchResultsCard metadata={{ webSearch }} /></>)
      assert.ok(container.querySelector('[data-testid="workflow-run-retry"]'))
      assert.ok(container.querySelector('[data-testid="web-search-card"] button'))
    } finally { await view.close() }
  })
})
