import { PagePreview } from '../../src/components/features/knowledge/PagePreview'
import { KnowledgeProvider } from '../../src/components/features/knowledge/KnowledgeProvider'
import { FinderTreeSidebar } from '../../src/components/features/knowledge/finder/FinderTreeSidebar'
import type { KnowledgePageRecord } from '../../src/facades/knowledge/hooks'

const spaceId = '90000000-0000-4000-8000-000000000021'
const page: KnowledgePageRecord = {
  id: '90000000-0000-4000-8000-000000000022', spaceId,
  title: 'Ticket delivery runbook and verification checklist', summary: null,
  kind: 'document', metadata: null, parentPageId: null, position: 0, status: 'published', labels: [],
  latestVersion: null, publishedVersion: null, publishedVersionId: null,
  sourceRef: 'fixture', visibilityReason: 'fixture', policyChainTrace: [],
  createdAt: '2026-10-08T00:00:00.000Z', updatedAt: '2026-10-08T00:00:00.000Z',
}
const noop = () => {}
const ready = { isError: false, isLoading: false, refetch: noop }

/** The same private scoped tree and published reader, hosted in an agent-width pane. */
export const AgentDocumentFixture = () => (
  <KnowledgeProvider agentId="90000000-0000-4000-8000-000000000020" spaceId={spaceId}>
  <div className="flex h-screen min-w-0" style={{ maxWidth: 632 }}>
    <div className="hidden h-full w-[280px] flex-none sm:block">
      <FinderTreeSidebar
        activePageId={page.id}
        browseTo={noop}
        createFolderColumnKey={null}
        createFolderPending={false}
        onCancelFolder={noop}
        onSubmitFolder={noop}
        onOpenDocument={noop}
        onOpenRoot={noop}
        onOpenAgent={noop}
        pagePath={[]}
        pagesQuery={ready}
        rootQuery={{ ...ready, isLoading: true }}
        rowsIn={(parent) => parent ? [] : [page]}
        scopedSpaceId={spaceId}
        selectedSpaceId={spaceId}
      />
    </div>
    <div className="min-w-0 flex-1" data-testid="agent-document-reader">
      <PagePreview
        bodyQuery={ready}
        breadcrumbPages={[]}
        canWrite
        onArchive={async () => {}}
        onBrowseRoot={noop}
        onEdit={noop}
        onOpenHistory={noop}
        onOpenBreadcrumb={noop}
        onPublish={noop}
        page={page}
        spaceName="CTO documents"
      />
    </div>
  </div>
  </KnowledgeProvider>
)
