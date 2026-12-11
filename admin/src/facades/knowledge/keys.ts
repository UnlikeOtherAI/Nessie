// Knowledge-base cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const documentPublicLinkKeys = {
  all: ['document-public-links'] as const,
  detail: (pageId?: string) => ['document-public-links', 'detail', pageId ?? 'none'] as const,
  list: () => ['document-public-links', 'list'] as const,
}

export const sharedDocumentKeys = {
  all: ['shared-document'] as const,
  view: (token: string) => ['shared-document', token, 'view'] as const,
  content: (token: string, viewer: string) => ['shared-document', token, 'content', viewer] as const,
}

export const knowledgeKeys = {
  rootNavigation: ['knowledge-root', 'navigation'] as const,
  spaceNavigation: (id?: string) => ['knowledge-spaces', id ?? 'none', 'navigation'] as const,
  projectDocumentsNavigation: (id?: string) => ['knowledge-spaces', 'project-documents', id ?? 'none', 'navigation'] as const,
  pageNavigation: (spaceId?: string, rootId?: string) => rootId
    ? ['knowledge-pages', spaceId ?? 'none', 'summaries', 'shared', rootId, 'navigation'] as const
    : ['knowledge-pages', spaceId ?? 'none', 'summaries', 'navigation'] as const,
  latestNavigation: (projectId?: string) => ['knowledge-latest', projectId ?? 'organization', 'navigation'] as const,
  sharedNavigation: ['knowledge-shared-with-me', 'navigation'] as const,
  sharedPageSummaries: (spaceId: string | undefined, rootId: string) =>
    ['knowledge-pages', spaceId ?? 'none', 'summaries', 'shared', rootId] as const,
  designConversation: (pageId: string) => ['knowledge-page', pageId, 'design-conversation'] as const,
  pageAll: ['knowledge-page'] as const,
  pagesAll: ['knowledge-pages'] as const,
  latestAll: ['knowledge-latest'] as const,
  recentPagesAll: ['knowledge-recent-pages'] as const,
  annotations: (pageId?: string) =>
    ['knowledge-annotations', pageId ?? 'none'] as const,
  annotationsByKind: (pageId?: string, kind?: string) =>
    ['knowledge-annotations', pageId ?? 'none', kind ?? 'all'] as const,
  attachments: (pageId?: string) =>
    ['knowledge-page-attachments', pageId ?? 'none'] as const,
  // Backlinks are a view of one page's explicit links, so they nest under
  // that page: editing a page invalidates them along with its body.
  backlinks: (pageId?: string) =>
    ['knowledge-page', pageId ?? 'none', 'backlinks'] as const,
  // The tickets that link a page: the other end of a ticket's Documents links.
  linkedTickets: (pageId?: string) =>
    ['knowledge-page', pageId ?? 'none', 'linked-tickets'] as const,
  // What changed on a page, so it refreshes with the page like its backlinks.
  history: (pageId?: string) =>
    ['knowledge-page', pageId ?? 'none', 'history'] as const,
  bodyDisclosure: (pageId: string) => ['knowledge-body-disclosure', pageId] as const,
  myDocs: ['knowledge-my-docs'] as const,
  projectDocuments: (projectId?: string) =>
    ['knowledge-spaces', 'project-documents', projectId ?? 'none'] as const,
  // The Finder's virtual folders. Each is its own corpus computed by the
  // server across every readable space, so neither nests under a space's
  // pages: there is no space id to nest them by.
  latest: (projectId?: string) =>
    ['knowledge-latest', projectId ?? 'organization'] as const,
  page: (pageId?: string) => ['knowledge-page', pageId ?? 'none'] as const,
  packageRoutes: (pageId: string) => ['knowledge-page', pageId, 'package-routes'] as const,
  documentContents: (pageId: string, generation: string, versionId: string | undefined,
    section: number, query: string, searchPage: number) =>
    ['knowledge-page', pageId, 'document-contents', generation, versionId ?? 'none', section, query, searchPage] as const,
  // Get Info and the share list are views of one page, so they nest under it:
  // a rename or a share invalidates the page and reaches both.
  pageInfo: (pageId?: string) => ['knowledge-page', pageId ?? 'none', 'info'] as const,
  pageDirectory: (pageId: string) => ['knowledge-page', pageId, 'directory'] as const,
  itemAccess: (id?: string) => ['knowledge-page', id ?? 'none', 'access'] as const,
  pageShares: (pageId?: string) => ['knowledge-page', pageId ?? 'none', 'shares'] as const,
  pages: (spaceId?: string) => ['knowledge-pages', spaceId ?? 'none'] as const,
  pageSummaries: (spaceId?: string) => ['knowledge-pages', spaceId ?? 'none', 'summaries'] as const,
  // A listed folder's review badges and whether the viewer may set up a
  // document trigger: views of the space's pages, so a page write (a save, a
  // move) that invalidates the listing re-reads its badges with it.
  documentTriggersAll: (spaceId?: string) =>
    ['knowledge-pages', spaceId ?? 'none', 'document-triggers'] as const,
  documentTriggers: (spaceId: string | undefined, pageIds: string) =>
    ['knowledge-pages', spaceId ?? 'none', 'document-triggers', pageIds] as const,
  root: ['knowledge-root'] as const,
  // The subtree of one shared folder inside a space the viewer cannot
  // otherwise read — a different corpus from that space's whole page list,
  // and deliberately a different entry so it cannot be served in its place.
  sharedSubtree: (spaceId?: string, rootPageId?: string) =>
    ['knowledge-pages', spaceId ?? 'none', 'shared', rootPageId ?? 'none'] as const,
  sharedWithMe: ['knowledge-shared-with-me'] as const,
  spaceInfo: (spaceId?: string) => ['knowledge-spaces', spaceId ?? 'none', 'info'] as const,
  // A queued cross-space transfer, addressed by its own job id. It is not a
  // view of any one space or page — it spans two spaces and the rows it is
  // moving change identity under it — so it gets its own entry rather than
  // nesting under either end.
  transfer: (transferId?: string) => ['knowledge-transfer', transferId ?? 'none'] as const,
  recentPages: (projectId: string | undefined, limit: number) =>
    ['knowledge-recent-pages', projectId ?? 'none', limit] as const,
  // A project-scoped list is a different corpus from the org-wide one, so it
  // gets its own entry under the shared spaces root.
  scopedSpaces: (projectId?: string) =>
    ['knowledge-spaces', projectId ?? 'organization'] as const,
  space: (spaceId?: string) => ['knowledge-spaces', spaceId ?? 'none'] as const,
  spaces: ['knowledge-spaces'] as const,
  // A spreadsheet's bootstrap and its per-sheet filter model are views of one
  // page's workbook, so they nest under that page: restoring a version or
  // switching kind invalidates them along with the page itself.
  spreadsheet: (pageId?: string) => ['knowledge-page', pageId ?? 'none', 'spreadsheet'] as const,
  spreadsheetFilter: (pageId?: string, sheet?: number) =>
    ['knowledge-page', pageId ?? 'none', 'spreadsheet', 'filter', sheet ?? 'all'] as const,
  workbookPreview: (pageId: string | undefined, versionId: string | undefined, sheet: string | undefined,
    firstRow: number, limit: number) =>
    ['knowledge-page', pageId ?? 'none', 'workbook', versionId ?? 'none', sheet ?? 'first', firstRow, limit] as const,
  storageUsage: (scopeType: string, scopeId?: string) =>
    ['knowledge-storage-usage', scopeType, scopeId ?? 'self'] as const,
  versions: (pageId?: string) => ['knowledge-versions', pageId ?? 'none'] as const,
  wikilinkSuggestions: (query: string) =>
    ['knowledge-wikilink-suggestions', query] as const,
  archive: (pageId?: string, versionId?: string) =>
    ['knowledge-archive', pageId ?? 'none', versionId ?? 'none'] as const,
  archiveEntry: (pageId?: string, versionId?: string, path?: string | null) =>
    ['knowledge-archive-entry', pageId ?? 'none', versionId ?? 'none', path ?? 'none'] as const,
}
