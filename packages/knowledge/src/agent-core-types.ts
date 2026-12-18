import type {
  KnowledgeAuthorType,
  KnowledgeDocumentOrigin,
  KnowledgeDocumentTrust,
  KnowledgePageVersionBasisScope,
  KnowledgePageVersionDisclosureSource,
} from './types.js'

export type AgentCoreMigrationDraft = {
  attachmentId: string
  basisScopes?: KnowledgePageVersionBasisScope[]
  disclosureSources?: KnowledgePageVersionDisclosureSource[]
  role: 'identity' | 'working_rules'
}

export type AgentCoreMigrationInput = {
  origin?: KnowledgeDocumentOrigin
  trust?: KnowledgeDocumentTrust
  agentId: string
  authorId: string
  authorType: KnowledgeAuthorType
  drafts: AgentCoreMigrationDraft[]
  organizationId: string
  projectId: string
  spaceId: string
}

export type AgentCoreMigrationResult =
  | { kind: 'migrated'; pageIds: string[] }
  | { kind: 'already_migrated' }
  | { kind: 'stale' }

/** A staged canonical Markdown file and the published version it replaces. */
export type AgentCoreDocumentUpdateDraft = {
  attachmentId: string
  basisScopes?: KnowledgePageVersionBasisScope[]
  disclosureSources?: KnowledgePageVersionDisclosureSource[]
  expectedPublishedVersionId?: string
  role: 'identity' | 'working_rules'
}

/**
 * Replaces one or both active core documents.  A blank migrated agent has no
 * mappings yet, so its first non-empty edit supplies both roles and creates
 * them together.
 */
export type AgentCoreDocumentUpdateInput = {
  viewer?: import('./agent-core-drafts.js').CoreDraftViewer
  origin?: KnowledgeDocumentOrigin
  trust?: KnowledgeDocumentTrust
  agentId: string
  authorId: string
  authorType: KnowledgeAuthorType
  drafts: AgentCoreDocumentUpdateDraft[]
  organizationId: string
  projectId: string
  spaceId: string
}

export type AgentCoreDocumentUpdateResult =
  | { kind: 'updated'; pageIds: string[] }
  | { kind: 'stale' }
