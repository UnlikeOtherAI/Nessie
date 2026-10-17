import type {
  AddFileVersionInput,
  AddedFileVersion,
  CreatePageInput,
  CreateSpaceInput,
  HybridSearchPagesInput,
  KnowledgePageCursorPage,
  KnowledgePageRecord,
  KnowledgePageTreeNode,
  KnowledgePageVersionRecord,
  KnowledgeProviderCapabilities,
  KnowledgeProviderKind,
  KnowledgeRecentPageRecord,
  KnowledgeSearchHit,
  KnowledgeSpaceMemberValidator,
  KnowledgeSpaceRecord,
  ListPagesInput,
  ListRecentPagesInput,
  ListSpacesInput,
  MovePageInput,
  PublishPageInput,
  RestorePageVersionInput,
  SearchPagesInput,
  UpdatePageInput,
  UpdateSpaceInput,
} from './types.js'
import type {
  AgentCoreDocumentUpdateInput,
  AgentCoreDocumentUpdateResult,
  AgentCoreMigrationInput,
  AgentCoreMigrationResult,
} from './agent-core-types.js'

/** The contract shared by native storage and external knowledge providers. */
export type KnowledgeProvider = {
  capabilities: KnowledgeProviderCapabilities
  releasedPublishedPage?: <T extends KnowledgePageRecord>(
    page: T,
    viewer: import('@nessie/runtime').DisclosureViewer,
  ) => Promise<T | null>
  id: string
  kind: KnowledgeProviderKind
  addFileVersion: (input: AddFileVersionInput) => Promise<AddedFileVersion | null>
  archivePage: (organizationId: string, pageId: string) => Promise<KnowledgePageRecord | null>
  archiveSpace: (organizationId: string, spaceId: string) => Promise<KnowledgeSpaceRecord | null>
  createPage: (input: CreatePageInput) => Promise<KnowledgePageRecord>
  migrateAgentCoreDocuments?: (input: AgentCoreMigrationInput) => Promise<AgentCoreMigrationResult>
  updateAgentCoreDocuments?: (input: AgentCoreDocumentUpdateInput) => Promise<AgentCoreDocumentUpdateResult>
  createSpace: (
    input: CreateSpaceInput,
    validateMembers?: KnowledgeSpaceMemberValidator,
  ) => Promise<KnowledgeSpaceRecord>
  getPage: (organizationId: string, pageId: string) => Promise<KnowledgePageRecord | null>
  getSpace: (organizationId: string, spaceId: string) => Promise<KnowledgeSpaceRecord | null>
  listPages: (input: ListPagesInput) => Promise<KnowledgePageTreeNode[]>
  listPageSummaries: (
    input: import('./native-page-summaries.js').ListPageSummariesInput,
  ) => Promise<KnowledgePageTreeNode[]>
  listRecentPages: (input: ListRecentPagesInput) => Promise<KnowledgeRecentPageRecord[]>
  listSpaces: (input: ListSpacesInput) => Promise<KnowledgePageCursorPage<KnowledgeSpaceRecord>>
  listVersions: (
    organizationId: string,
    pageId: string,
  ) => Promise<KnowledgePageVersionRecord[]>
  movePage: (input: MovePageInput) => Promise<KnowledgePageRecord | null>
  publishPage: (input: PublishPageInput) => Promise<KnowledgePageRecord | null>
  restoreVersion: (input: RestorePageVersionInput) => Promise<KnowledgePageRecord | null>
  searchPages: (input: SearchPagesInput) => Promise<KnowledgePageCursorPage<KnowledgeSearchHit>>
  searchPagesHybrid?: (
    input: HybridSearchPagesInput,
  ) => Promise<KnowledgePageCursorPage<KnowledgeSearchHit>>
  updatePage: (pageId: string, input: UpdatePageInput) => Promise<KnowledgePageRecord | null>
  updateSpace: (
    organizationId: string,
    spaceId: string,
    input: UpdateSpaceInput,
    validateMembers?: KnowledgeSpaceMemberValidator,
  ) => Promise<KnowledgeSpaceRecord | null>
}
