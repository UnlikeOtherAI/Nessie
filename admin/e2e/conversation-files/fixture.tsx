import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import {
  ChannelFileRecordSchema, KnowledgeDirectoryPageSchema, KnowledgePageSummarySchema, KnowledgeRootSchema,
  SaveChatAttachmentToDocsBodySchema, SavedChatAttachmentDocumentSchema, type ChannelFileRecord,
} from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom'

import { ChannelFilesPanel } from '../../src/components/features/channels/panels/ChannelFilesPanel'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { AgentRecord, ChannelRecord } from '../../src/lib/api-client'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { installTriggerPageSession } from '../agent-triggers/trigger-page'
import '../../src/styles.css'

/**
 * A conversation's Files tab over a stubbed transport
 * (docs/testing/conversation-files.md): the real `ChannelFilesPanel` inside a
 * scrolling column, in each state a person meets.
 *
 *   ?scenario=files      a direct conversation with an agent: images, a PDF, other files
 *   ?scenario=paged      230 files, so the grid has three pages
 *   ?scenario=named      two conversations, 115 files in each, newest first
 *   ?scenario=page-error the first two reads of page two fail
 *   ?scenario=filtered   no visible files on the first page, more on the next
 *   ?scenario=empty      the same agent, nothing sent yet
 *   ?scenario=assistant  the Personal Assistant, which has no documents to link to
 *   ?scenario=channel    an ordinary channel with no single agent
 *   ?scenario=no-access  an agent whose documents this reader may not open
 *   ?scenario=error      the first read fails; Retry succeeds
 *
 * `&theme=midnight` draws it dark. Pictures are drawn here on a canvas, so no
 * image file is stored and nothing private is shown. Every read is recorded in
 * `window.__conversationFilesFixture`.
 */

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'files'
document.documentElement.dataset.theme = params.get('theme') ?? 'nebula'

const uuid = (n: number) => `62000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const CHANNEL_ID = uuid(1)
const THREAD_ID = uuid(2)
const AGENT_ID = uuid(3)
const ASSISTANT_ID = uuid(4)

const scout = {
  agentKind: 'shared', channelIds: [CHANNEL_ID], id: AGENT_ID, name: 'Scout', role: 'Research',
  status: 'idle', systemManaged: false, visibility: 'team',
} as unknown as AgentRecord
const assistant = {
  agentKind: 'personal_assistant', channelIds: [CHANNEL_ID], id: ASSISTANT_ID, name: 'Personal Assistant',
  role: 'Assistant', status: 'idle', systemManaged: true, visibility: 'team',
} as unknown as AgentRecord
const agent = scenario === 'channel' ? null : scenario === 'assistant' ? assistant : scout
const channel = {
  id: CHANNEL_ID, isGroupDm: false, label: agent?.name ?? 'Launch planning',
  type: agent ? 'dm' : 'standard', visibility: agent ? 'private' : 'public',
} as unknown as ChannelRecord

const NAMES: Array<[string, string]> = [
  ['harbour-at-dawn.jpg', 'image/jpeg'],
  ['Q3 delivery report.pdf', 'application/pdf'],
  ['whiteboard-sketch.png', 'image/png'],
  ['forecast-2027.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['team-offsite.jpg', 'image/jpeg'],
  ['meeting-notes.md', 'text/markdown'],
  ['launch-plan-final-v3-with-comments-from-everyone.docx',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['logo-draft.png', 'image/png'],
  ['interview-recording.m4a', 'audio/mp4'],
  ['site-photos.zip', 'application/zip'],
  ['roadmap.png', 'image/png'],
  ['export.csv', 'text/csv'],
  ['demo-walkthrough.mp4', 'video/mp4'],
  ['kitchen-garden.jpg', 'image/jpeg'],
  ['pitch-deck.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ['config.json', 'application/json'],
  ['receipt-scan.jpg', 'image/jpeg'],
  ['README', 'application/octet-stream'],
]

const file = (index: number, filename: string, mime: string): ChannelFileRecord => ChannelFileRecordSchema.parse({
  createdAt: new Date(Date.UTC(2026, 10, 9, 14, 0) - index * 3_600_000).toISOString(),
  filename, hasThumbnail: mime.startsWith('image/'), id: uuid(1000 + index),
  kind: mime.startsWith('image/') ? 'image' : 'file', messageId: uuid(5000 + index), mime,
  source: {
    authorName: 'Scout', threadTitle: scenario === 'named' && index % 2 ? 'Research' : 'Launch review', rootMessageId: uuid(8),
    sentAt: new Date(Date.UTC(2026, 10, 9, 14, 0) - index * 3_600_000).toISOString(),
  },
  organizationId: uuid(9), sizeBytes: String(48_000 + index * 913),
  threadId: scenario === 'named' && index % 2 ? uuid(5) : THREAD_ID,
})
const FEW = NAMES.map(([filename, mime], index) => file(index, filename, mime))
const MANY = Array.from({ length: 230 }, (_, index) => {
  const [filename, mime] = NAMES[index % NAMES.length]!
  const dot = filename.lastIndexOf('.')
  return file(index, dot > 0 ? `${filename.slice(0, dot)}-${index + 1}${filename.slice(dot)}` : `${filename}-${index + 1}`, mime)
})
const files = scenario === 'empty' ? [] : ['paged', 'named', 'page-error', 'filtered'].includes(scenario) ? MANY : FEW

// The viewer saves a copy to the reader's own Docs, independent of the agent's documents link.
const docs = KnowledgeRootSchema.parse({
  myDocuments: {
    spaceId: uuid(20), name: 'My Documents', canWrite: true, canManageAccess: true, visibility: 'private',
    writeRestricted: false, ownerAgentId: null, projectId: uuid(21), projectName: null, updatedAt: FEW[0]!.createdAt,
  },
  projects: [], agentHomes: [], shared: [], sharedWithMeCount: 0, sharedTruncated: false, agentHomesTruncated: false,
})
const { spaceId, projectId, updatedAt } = docs.myDocuments
const folder = KnowledgePageSummarySchema.parse({
  id: uuid(22), spaceId, projectId, organizationId: uuid(9), title: 'Conversation notes', kind: 'folder',
  parentPageId: null, position: 0, status: 'published', labels: [], childPageIds: [], revision: 0,
  summary: null, metadata: null, latestVersion: null, publishedVersion: null, publishedVersionId: null,
  visibility: 'private', sensitivityTier: 'normal', taskId: null, createdBy: uuid(23), deletedAt: null,
  createdAt: updatedAt, updatedAt, sourceRef: 'fixture', visibilityReason: 'private', policyChainTrace: [],
})
const copies = new Map<string, typeof folder>()

/** A picture for an image tile: a sky, a sun and two hills, in colours taken from its position. */
const drawPicture = (seed: number, size: number): Promise<Blob> => {
  const canvas = Object.assign(document.createElement('canvas'), { height: size, width: Math.round(size * 1.4) })
  const context = canvas.getContext('2d')!
  const hue = (seed * 47) % 360
  const sky = context.createLinearGradient(0, 0, 0, canvas.height)
  sky.addColorStop(0, `hsl(${hue} 70% 62%)`)
  sky.addColorStop(1, `hsl(${(hue + 40) % 360} 80% 84%)`)
  context.fillStyle = sky
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = `hsl(${(hue + 180) % 360} 90% 88%)`
  context.beginPath()
  context.arc(canvas.width * (0.25 + (seed % 5) * 0.12), canvas.height * 0.32, size * 0.13, 0, Math.PI * 2)
  context.fill()
  for (const [offset, light] of [[0.62, 38], [0.78, 26]] as const) {
    context.fillStyle = `hsl(${(hue + 120) % 360} 45% ${light}%)`
    context.beginPath()
    context.moveTo(0, canvas.height)
    context.quadraticCurveTo(canvas.width * (0.2 + (seed % 3) * 0.2), canvas.height * (offset - 0.3),
      canvas.width, canvas.height * offset)
    context.lineTo(canvas.width, canvas.height)
    context.fill()
  }
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob!), 'image/png'))
}

// A signed-in member; only the session read goes through this.
installTriggerPageSession('author')

const fixture = { bytes: [] as string[], failures: 0, location: '', reads: [] as string[] }
;(window as unknown as { __conversationFilesFixture: typeof fixture }).__conversationFilesFixture = fixture

// The viewer and the tiles fetch bytes themselves, with the bearer token; the
// stubbed client below never sees those reads.
const passThrough = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const path = new URL(input instanceof Request ? input.url : String(input), location.origin).pathname
  const match = /^\/api\/attachments\/([^/]+)(\/thumbnail)?$/.exec(path)
  if (!match) return passThrough(input, init)
  fixture.bytes.push(path)
  const record = files.find((entry) => entry.id === match[1])
  if (!record) return new Response(null, { status: 404 })
  const index = files.indexOf(record)
  if (record.kind === 'image') {
    return new Response(await drawPicture(index, match[2] ? 240 : 900), { headers: { 'content-type': 'image/png' } })
  }
  if (match[2]) return new Response(null, { status: 404 })
  return new Response(`Demo contents of ${record.filename}.\n`, { headers: { 'content-type': 'text/plain' } })
}

const client = {
  delete: async () => ({ ok: true }),
  get: async (path: string) => {
    fixture.reads.push(path)
    if (path === '/api/v1/knowledge/root') return docs
    if (path === `/api/v1/knowledge/spaces/${spaceId}/page-summaries`) return [folder, ...copies.values()]
    if (path.startsWith('/api/v1/knowledge/directory/pages/')) {
      const page = copies.get(path.split('/').at(-1) ?? '')
      return KnowledgeDirectoryPageSchema.parse({
        page, listInSpace: true, shared: null,
        home: { spaceId, projectId, spaceName: docs.myDocuments.name, rootKind: 'personal',
          ownerAgentId: null, projectName: null,
          parentPath: page?.parentPageId ? [{ id: folder.id, title: folder.title }] : [] },
      })
    }
    if (path === `/api/v1/agents/${AGENT_ID}/docs`) {
      return { space: scenario === 'no-access' ? { canRead: false } : { canRead: true, id: uuid(7), name: 'Scout' } }
    }
    return []
  },
  // What `GET /api/v1/messaging/channels/:channelId/files` answers: a page newest first and a forward cursor.
  getPage: async (path: string) => {
    fixture.reads.push(path)
    const url = new URL(path, location.origin)
    if (url.pathname !== `/api/v1/messaging/channels/${CHANNEL_ID}/files`) return { data: [], meta: { hasMore: false } }
    if (scenario === 'error' && fixture.failures === 0) {
      fixture.failures += 1
      throw new Error('The fixture refuses the first read')
    }
    const limit = Number(url.searchParams.get('limit') ?? 25)
    const start = Number(url.searchParams.get('cursor')?.split(':').at(-1) ?? 0)
    if (scenario === 'page-error' && start === limit && fixture.failures < 2) {
      fixture.failures += 1
      throw new Error('Page two could not load')
    }
    const threadId = url.searchParams.get('threadId')
    const matching = threadId ? files.filter(item => item.threadId === threadId) : files
    const hasMore = start + limit < matching.length
    return {
      data: scenario === 'filtered' && start === 0 ? [] : matching.slice(start, start + limit),
      meta: { hasMore, nextCursor: hasMore ? `fixture:${start + limit}` : null, prevCursor: null },
    }
  },
  patch: async () => ({ ok: true }),
  post: async (path: string, body: unknown) => {
    const source = files.find((entry) => path === `/api/attachments/${entry.id}/save-to-docs`)
    if (!source) throw new Error('Unknown fixture attachment')
    const target = SaveChatAttachmentToDocsBodySchema.parse(body)
    if (target.spaceId !== spaceId || (target.parentPageId && target.parentPageId !== folder.id)) {
      throw new Error('Unknown fixture folder')
    }
    const pageId = target.key
    copies.set(pageId, KnowledgePageSummarySchema.parse({
      ...folder, id: pageId, kind: 'file', parentPageId: target.parentPageId,
      title: source.filename, mime: source.mime, sizeBytes: source.sizeBytes,
    }))
    return SavedChatAttachmentDocumentSchema.parse({
      pageId, spaceId, path: `/knowledge-base/spaces/${spaceId}?pageId=${pageId}`,
    })
  },
  put: async () => ({ ok: true }),
} as unknown as ApiClient

/** Where the documents link led, so the runner can read the address it arrived at. */
const Arrived = () => {
  const arrived = useLocation()
  fixture.location = `${arrived.pathname}${arrived.search}`
  return <p className="p-6 text-sm" data-testid="arrived">{arrived.pathname}{arrived.search}</p>
}

// The conversation's own frame: a full-height column whose content scrolls.
const shell = (body: ReactNode) => (
  <LocalBackProvider>
    <div className="flex h-dvh min-h-0 flex-col" data-ready="true" style={{ background: 'var(--main)' }}>
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden" data-testid="channel-content-scroll">
        {body}
      </div>
    </div>
  </LocalBackProvider>
)

const router = createMemoryRouter([
  { element: shell(<Arrived />), path: '/knowledge-base/spaces/:spaceId' },
  { element: shell(<Arrived />), path: '/channels/:channelId/threads/:threadId/replies/:rootId' },
  { element: shell(<ChannelFilesPanel agent={agent} channel={channel} />), path: '/channels/:channelId/threads/:threadId' },
  { element: shell(<ChannelFilesPanel agent={agent} channel={channel} />), path: '*' },
], { initialEntries: [scenario === 'named'
  ? `/channels/${CHANNEL_ID}/threads/${THREAD_ID}?tab=files` : `/channels/${CHANNEL_ID}?tab=files`] })

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthSessionProvider>
      <ApiClientProvider client={client}>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>,
)
