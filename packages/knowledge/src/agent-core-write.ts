import { Readable } from 'node:stream'

import type { PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import {
  assertAgentFieldAuthority,
  type AgentEditActor,
  type FileService,
  type LedgerAttribution,
} from '@nessie/runtime'

import {
  ensureAgentDocsSpace,
  resolveAgentDocumentProjectId,
} from './provisioning.js'
import { loadActiveAgentCoreDocuments, type ActiveCoreDocument } from './agent-core-documents.js'
import { recoverEmptyAgentCoreSources } from './agent-core-source-recovery.js'
import { CORE_DOCUMENT_ROLES, coreDocumentFilename } from './agent-core-contract.js'
import type { KnowledgeProvider } from './types.js'
import type { VersionIntent } from './version-collapse.js'
import type {
  KnowledgeAuthorType,
  KnowledgeDocumentOrigin,
  KnowledgeDocumentTrust,
  KnowledgePageVersionBasisScope,
  KnowledgePageVersionDisclosureSource,
} from './types.js'

const DEFAULT_CORE_TOKEN_BUDGET = 2_000

const estimatedTokens = (text: string): number => Math.ceil(text.length / 4)

/**
 * Advice, never a refusal: above this estimate the agent page says the
 * instructions are long. Every run still admits them whole; the model's real
 * context window is the only limit they meet.
 */
export const agentCoreTokenBudget = (): number => {
  const value = Number.parseInt(process.env.NESSIE_AGENT_CORE_TOKEN_BUDGET ?? '', 10)
  return Number.isSafeInteger(value) && value > 0 ? value : DEFAULT_CORE_TOKEN_BUDGET
}

export const estimateAgentCoreTokens = (
  documents: readonly { markdown: string }[],
): number => documents.reduce((total, document) => total + estimatedTokens(document.markdown), 0)

const deleteStaged = async (
  files: FileService,
  ids: readonly string[],
  organizationId: string,
  attribution: LedgerAttribution,
): Promise<void> => {
  await Promise.all(ids.map((id) => files.delete(id, organizationId, attribution,
    undefined, { onlyUnreferenced: true }).catch(() => undefined)))
}

const stage = async (
  files: FileService,
  input: {
    attribution: LedgerAttribution
    organizationId: string
    projectId: string
    role: 'identity' | 'working_rules'
    spaceId: string
    text: string
    uploaderId: string | null
  },
): Promise<string> => {
  const body = Object.assign(Readable.from([Buffer.from(input.text, 'utf8')]), { truncated: false })
  const stored = await files.store({
    attribution: input.attribution,
    body,
    filename: coreDocumentFilename(input.role),
    mime: 'text/markdown; charset=utf-8',
    organizationId: input.organizationId,
    scope: { projectId: input.projectId, spaceId: input.spaceId },
    uploaderId: input.uploaderId,
  })
  if (!body.truncated) return stored.attachment.id
  await deleteStaged(files, [stored.attachment.id], input.organizationId, input.attribution)
  throw new Error('Core instruction upload exceeded the permitted file size')
}

const readCore = async (
  prisma: PrismaClient,
  files: FileService,
  agentId: string,
  organizationId: string,
  authorize?: Parameters<typeof loadActiveAgentCoreDocuments>[1]['authorize'],
): Promise<ActiveCoreDocument[]> => loadActiveAgentCoreDocuments(prisma, {
  agentId,
  authorize,
  organizationId,
  readMarkdownAttachment: async (attachmentId, tenantId) => {
    const opened = await files.openStream(attachmentId, tenantId)
    return opened?.stream ?? null
  },
})

export type CanonicalAgentCore = {
  documents: ActiveCoreDocument[]
  estimatedTokens: number
  speakingStyle: string
  systemPrompt: string
}

export type EnsureCanonicalAgentCoreInput = {
  /** Provenance of newly provisioned files, e.g. a published store copy. */
  origin?: KnowledgeDocumentOrigin
  trust?: KnowledgeDocumentTrust
  agentId: string
  attribution: LedgerAttribution
  authorId: string
  authorType: KnowledgeAuthorType
  organizationId: string
  /**
   * Repair the durable files without opening their contents in this helper.
   * Run admission uses this so its live authorization and provenance callback
   * remains the only doorway through which instruction bytes are read.
   */
  provisionOnly?: boolean
  sourceDisclosure?: Partial<Record<
    'identity' | 'working_rules',
    {
      basisScopes?: KnowledgePageVersionBasisScope[]
      disclosureSources?: KnowledgePageVersionDisclosureSource[]
    }
  >>
  uploaderId: string | null
}

const toCanonical = (documents: ActiveCoreDocument[]): CanonicalAgentCore => {
  const identity = documents.find((document) => document.role === 'identity')?.markdown ?? ''
  const workingRules = documents.find((document) => document.role === 'working_rules')?.markdown ?? ''
  return {
    documents,
    estimatedTokens: estimateAgentCoreTokens([
      { markdown: identity },
      { markdown: workingRules },
    ]),
    speakingStyle: workingRules,
    systemPrompt: identity,
  }
}

/**
 * Read the active, published core. Callers use this instead of Agent's retired
 * text columns once the migration marker exists.
 */
export const readCanonicalAgentCore = async (
  prisma: PrismaClient,
  files: FileService,
  input: {
    agentId: string
    authorize?: Parameters<typeof loadActiveAgentCoreDocuments>[1]['authorize']
    organizationId: string
  },
): Promise<CanonicalAgentCore | null> => {
  const marker = await prisma.operationReceipt.findUnique({
    where: {
      scopeKind_scopeId_operationKey: {
        scopeKind: OPERATION_RECEIPT_SCOPE.AGENT_CORE_DOCUMENT_MIGRATION,
        scopeId: 'agent',
        operationKey: input.agentId,
      },
    },
    select: { id: true },
  })
  if (!marker) return null
  return toCanonical(await readCore(
    prisma,
    files,
    input.agentId,
    input.organizationId,
    input.authorize,
  ))
}

/**
 * Idempotently crosses an ordinary agent onto its two canonical Markdown
 * instruction files. This is used by every creation/read/run doorway, so a
 * process failure can leave at most staged bytes: the next doorway repairs a
 * marker-zero cutover or retries an unmarked migration under the provider's
 * advisory lock.
 */
export const ensureCanonicalAgentCore = async (
  prisma: PrismaClient,
  provider: KnowledgeProvider,
  files: FileService,
  input: EnsureCanonicalAgentCoreInput,
): Promise<CanonicalAgentCore | null> => {
  if (!provider.migrateAgentCoreDocuments || !provider.updateAgentCoreDocuments) {
    throw new Error('The active knowledge provider cannot provision agent core documents')
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const agent = await prisma.agent.findFirst({
      where: { id: input.agentId, organizationId: input.organizationId },
      select: {
        id: true,
        name: true,
        projectId: true,
        speakingStyle: true,
        systemManaged: true,
        systemPrompt: true,
      },
    })
    if (!agent) throw new Error('Agent is unavailable for core document provisioning')
    if (agent.systemManaged) return null

    const markerRow = await prisma.operationReceipt.findUnique({
      where: {
        scopeKind_scopeId_operationKey: {
          scopeKind: OPERATION_RECEIPT_SCOPE.AGENT_CORE_DOCUMENT_MIGRATION,
          scopeId: 'agent',
          operationKey: agent.id,
        },
      },
      select: { payload: true },
    })
    const markerPayload = (markerRow?.payload && typeof markerRow.payload === 'object' && !Array.isArray(markerRow.payload))
      ? markerRow.payload as { documentCount?: number }
      : null
    const marker = markerRow ? { documentCount: typeof markerPayload?.documentCount === 'number' ? markerPayload.documentCount : 0 } : null
    if (marker?.documentCount === CORE_DOCUMENT_ROLES.length) {
      await recoverEmptyAgentCoreSources(prisma, provider, files, input)
      if (input.provisionOnly) return null
      const existing = await readCanonicalAgentCore(prisma, files, {
        agentId: agent.id, organizationId: input.organizationId,
      })
      if (!existing) throw new Error('Agent core migration marker has no canonical documents')
      return existing
    }

    const projectId = await resolveAgentDocumentProjectId(prisma, {
      agentId: agent.id,
      organizationId: input.organizationId,
      preferredProjectId: agent.projectId,
    })

    const home = await ensureAgentDocsSpace(prisma, {
      agentId: agent.id,
      agentName: agent.name,
      organizationId: input.organizationId,
      projectId,
    })
    const staged: Array<{
      attachmentId: string
      basisScopes?: KnowledgePageVersionBasisScope[]
      disclosureSources?: KnowledgePageVersionDisclosureSource[]
      role: 'identity' | 'working_rules'
    }> = []
    try {
      for (const role of CORE_DOCUMENT_ROLES) {
        staged.push({
          attachmentId: await stage(files, {
            attribution: input.attribution,
            organizationId: input.organizationId,
            projectId,
            role,
            spaceId: home.spaceId,
            text: role === 'identity' ? agent.systemPrompt ?? '' : agent.speakingStyle ?? '',
            uploaderId: input.uploaderId,
          }),
          ...input.sourceDisclosure?.[role],
          role,
        })
      }
      const result = marker
        ? await provider.updateAgentCoreDocuments({
            agentId: agent.id,
            authorId: input.authorId,
            authorType: input.authorType,
            drafts: staged,
            ...(input.origin ? { origin: input.origin } : {}),
            ...(input.trust ? { trust: input.trust } : {}),
            organizationId: input.organizationId,
            projectId,
            spaceId: home.spaceId,
          })
        : await provider.migrateAgentCoreDocuments({
            agentId: agent.id,
            authorId: input.authorId,
            authorType: input.authorType,
            drafts: staged,
            ...(input.origin ? { origin: input.origin } : {}),
            ...(input.trust ? { trust: input.trust } : {}),
            organizationId: input.organizationId,
            projectId,
            spaceId: home.spaceId,
          })
      if (result.kind === 'already_migrated') {
        await deleteStaged(
          files,
          staged.map((draft) => draft.attachmentId),
          input.organizationId,
          input.attribution,
        )
      } else if (result.kind === 'stale') {
        await deleteStaged(
          files,
          staged.map((draft) => draft.attachmentId),
          input.organizationId,
          input.attribution,
        )
        continue
      }
    } catch (error) {
      await deleteStaged(
        files,
        staged.map((draft) => draft.attachmentId),
        input.organizationId,
        input.attribution,
      )
      throw error
    }
    if (input.provisionOnly) return null
    const core = await readCanonicalAgentCore(prisma, files, {
      agentId: agent.id, organizationId: input.organizationId,
    })
    if (!core || core.documents.length !== CORE_DOCUMENT_ROLES.length) {
      throw new Error('Agent core document provisioning did not complete')
    }
    return core
  }
  throw new Error('Agent instructions changed while documents were being prepared; retry the operation')
}

/**
 * Applies a deliberate human core patch through FileService and the provider's
 * atomic published-version writer. The live UOA-backed agent-field decision is
 * made before any bytes are staged; ordinary notebook write access is not an
 * authority for this path.
 */
export const writeCanonicalAgentCore = async (
  prisma: PrismaClient,
  provider: KnowledgeProvider,
  files: FileService,
  input: {
    actor: AgentEditActor
    agentId: string
    attribution: LedgerAttribution
    organizationId: string
    speakingStyle?: string | null
    systemPrompt?: string
    userId: string
    /**
     * The agent page saves each field as it is committed, so its edits are
     * autosaves (`version-collapse.ts`); `version` also seals them, as leaving
     * the Instructions tab does.
     */
    versionIntent?: VersionIntent
  },
): Promise<CanonicalAgentCore> => {
  if (!provider.updateAgentCoreDocuments) {
    throw new Error('The active knowledge provider cannot update agent core documents')
  }
  const agent = await prisma.agent.findFirst({
    where: { id: input.agentId, organizationId: input.organizationId },
    select: {
      id: true,
      name: true,
      organizationId: true,
      ownerUserId: true,
      projectId: true,
      speakingStyle: true,
      systemManaged: true,
      systemPrompt: true,
      todosEnabled: true,
      visibility: true,
    },
  })
  if (!agent) {
    throw new Error('Agent is unavailable for core document editing')
  }
  await assertAgentFieldAuthority(prisma, input.actor, agent, {})
  const projectId = await resolveAgentDocumentProjectId(prisma, {
    agentId: agent.id,
    organizationId: input.organizationId,
    preferredProjectId: agent.projectId,
  })
  const home = await ensureAgentDocsSpace(prisma, {
    agentId: agent.id, agentName: agent.name, organizationId: input.organizationId, projectId,
  })
  await recoverEmptyAgentCoreSources(prisma, provider, files, {
    agentId: input.agentId, organizationId: input.organizationId,
    attribution: input.attribution, uploaderId: input.userId,
  })
  let existing = await readCanonicalAgentCore(prisma, files, {
    agentId: input.agentId, organizationId: input.organizationId,
  })
  if (!existing) {
    if (!provider.migrateAgentCoreDocuments) {
      throw new Error('The active knowledge provider cannot atomically migrate agent core documents')
    }
    const migrationDrafts: { attachmentId: string; role: 'identity' | 'working_rules' }[] = []
    try {
      for (const role of CORE_DOCUMENT_ROLES) {
        migrationDrafts.push({
          attachmentId: await stage(files, {
            attribution: input.attribution,
            organizationId: input.organizationId,
            projectId,
            role,
            spaceId: home.spaceId,
            text: role === 'identity' ? agent.systemPrompt ?? '' : agent.speakingStyle ?? '',
            uploaderId: input.userId,
          }),
          role,
        })
      }
      const migrated = await provider.migrateAgentCoreDocuments({
        agentId: input.agentId,
        authorId: input.userId,
        authorType: 'user',
        drafts: migrationDrafts,
        organizationId: input.organizationId,
        projectId,
        spaceId: home.spaceId,
      })
      if (migrated.kind === 'stale') throw new Error('Agent instructions changed while the core was being migrated')
      if (migrated.kind === 'already_migrated') {
        await deleteStaged(
          files,
          migrationDrafts.map((draft) => draft.attachmentId),
          input.organizationId,
          input.attribution,
        )
      }
    } catch (error) {
      await deleteStaged(
        files,
        migrationDrafts.map((draft) => draft.attachmentId),
        input.organizationId,
        input.attribution,
      )
      throw error
    }
    existing = await readCanonicalAgentCore(prisma, files, {
      agentId: input.agentId, organizationId: input.organizationId,
    })
    if (!existing) throw new Error('Agent core migration did not complete')
  }
  const systemPrompt = input.systemPrompt === undefined ? existing.systemPrompt : input.systemPrompt
  const speakingStyle = input.speakingStyle === undefined ? existing.speakingStyle : input.speakingStyle ?? ''
  // An autosaving editor resends a field it did not change; that writes no version.
  const autosave = input.versionIntent !== undefined
  const changed = (role: 'identity' | 'working_rules'): boolean => role === 'identity'
    ? input.systemPrompt !== undefined && (!autosave || systemPrompt !== existing.systemPrompt)
    : input.speakingStyle !== undefined && (!autosave || speakingStyle !== existing.speakingStyle)
  const sealOnly = input.systemPrompt === undefined && input.speakingStyle === undefined
  const roles: ('identity' | 'working_rules')[] = sealOnly
    ? []
    : existing.documents.length === 0 ? ['identity', 'working_rules'] : CORE_DOCUMENT_ROLES.filter(changed)
  if (roles.length === 0) {
    if (input.versionIntent === 'version') {
      await prisma.knowledgePage.updateMany({
        where: { organizationId: input.organizationId, coreDocumentFor: { agentId: input.agentId } },
        data: { openVersionId: null },
      })
    }
    return existing
  }
  const byRole = new Map(existing.documents.map((document) => [document.role, document]))
  const drafts: { attachmentId: string; expectedPublishedVersionId?: string; role: 'identity' | 'working_rules' }[] = []
  let released: string[] = []
  try {
    for (const role of roles) {
      const text = role === 'identity' ? systemPrompt : speakingStyle
      drafts.push({
        attachmentId: await stage(files, {
          attribution: input.attribution,
          organizationId: input.organizationId,
          projectId,
          role,
          spaceId: home.spaceId,
          text,
          uploaderId: input.userId,
        }),
        ...(byRole.get(role) ? { expectedPublishedVersionId: byRole.get(role)!.versionId } : {}),
        role,
      })
    }
    const result = await provider.updateAgentCoreDocuments({
      agentId: input.agentId, authorId: input.userId, authorType: 'user', drafts, organizationId: input.organizationId,
      projectId, spaceId: home.spaceId,
      ...(input.versionIntent ? { versionIntent: input.versionIntent } : {}),
    })
    if (result.kind === 'stale') throw new Error('Agent instructions changed while you were editing; reload and retry')
    released = result.releasedAttachmentIds ?? []
  } catch (error) {
    await deleteStaged(files, drafts.map((draft) => draft.attachmentId), input.organizationId, input.attribution)
    throw error
  }
  // Committed: the versions these edits replaced no longer name their bytes.
  await deleteStaged(files, released, input.organizationId, input.attribution)
  return toCanonical(await readCore(prisma, files, input.agentId, input.organizationId))
}
