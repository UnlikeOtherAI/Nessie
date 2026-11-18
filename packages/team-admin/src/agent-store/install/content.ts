import { Readable } from 'node:stream'

import type { PrismaClient } from '@prisma/client'
import { ensureAgentDocsSpace, resolveAgentDocumentProjectId, type KnowledgeProvider } from '@nessie/knowledge'
import type { FileService, LedgerAttribution } from '@nessie/runtime'
import { AgentStoreDocumentRoleSchema, type AuthorizedActionContext } from '@nessie/schemas'

import { createAgentTodoTemplate } from '../../agent-todo-templates.js'
import type { ChecklistItemValue } from '../checks/item-text.js'

/*
 * What a new agent is given beside its two instruction documents: documents
 * in its own Documents and checklists. One writer behind an Agent Store
 * install and an agent package (docs/standards/agent-templates.md →
 * "Installing a package"), so a document that travels arrives the same way
 * from either: a Markdown page of its own, in its folder, origin `import`, an
 * empty basis, published.
 */

export type InstallContext = {
  actor: AuthorizedActionContext
  agent: { homeChannelId: string | null; id: string; name: string }
  attribution: LedgerAttribution
  deps: { files: FileService; knowledge: KnowledgeProvider }
  place: { organizationId: string; teamId: string }
  prisma: PrismaClient
}

export type InstallDocument = {
  /** One of the roles a document may travel with; anything else is refused. */
  documentRole: string | null
  /** Its folders, joined by `/`; null at the top. */
  folder: string | null
  text: string
  title: string
}

const markdownBody = (text: string): Readable =>
  Object.assign(Readable.from([Buffer.from(text, 'utf8')]), { truncated: false })

const fileNameOf = (title: string): string => {
  const name = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 120) || 'Document'
  return /\.md$/iu.test(name) ? name : `${name}.md`
}

/** Each document as a Markdown page of its own, in its folder, origin `import`, an empty basis, published. */
export const writeInstalledDocuments = async (
  context: InstallContext,
  documents: readonly InstallDocument[],
): Promise<void> => {
  if (documents.length === 0) return
  const { actor, agent, deps, place, prisma } = context
  const userId = actor.actor.actorId
  const projectId = await resolveAgentDocumentProjectId(prisma, {
    agentId: agent.id, organizationId: place.organizationId, preferredProjectId: actor.tenant.projectId ?? null,
  })
  const home = await ensureAgentDocsSpace(prisma, {
    agentId: agent.id, agentName: agent.name, organizationId: place.organizationId, projectId,
  })
  const scope = { organizationId: place.organizationId, projectId, spaceId: home.spaceId }
  const author = { authorId: userId, authorType: 'user' as const, createdBy: userId }
  const folders = new Map<string, string>()
  const folderFor = async (path: string | null): Promise<string | null> => {
    let parent: string | null = null
    let at = ''
    for (const name of path?.split('/').filter((part) => part.trim() !== '') ?? []) {
      at = at === '' ? name : `${at}/${name}`
      const known = folders.get(at)
      parent = known ?? (await deps.knowledge.createPage({
        ...scope, ...author, kind: 'folder', parentPageId: parent, title: name,
      })).id
      folders.set(at, parent)
    }
    return parent
  }
  for (const item of documents) {
    const parentPageId = await folderFor(item.folder)
    const stored = await deps.files.store({
      attribution: context.attribution,
      body: markdownBody(item.text),
      filename: fileNameOf(item.title),
      mime: 'text/markdown; charset=utf-8',
      organizationId: place.organizationId,
      scope: { projectId, spaceId: home.spaceId, teamId: place.teamId },
      uploaderId: userId,
    })
    const page = await deps.knowledge.createPage({
      ...scope,
      ...author,
      attachmentId: stored.attachment.id,
      documentRole: AgentStoreDocumentRoleSchema.parse(item.documentRole),
      kind: 'file',
      origin: 'import',
      parentPageId,
      title: item.title,
      trust: 'unverified_import',
    }).catch(async (error: unknown) => {
      await deps.files.delete(stored.attachment.id, place.organizationId, context.attribution).catch(() => false)
      throw error
    })
    const bound = await prisma.attachment.updateMany({
      data: { knowledgePageId: page.id },
      where: { id: stored.attachment.id, organizationId: place.organizationId,
        OR: [{ knowledgePageId: null }, { knowledgePageId: page.id }] },
    })
    if (bound.count !== 1) throw new Error('Imported attachment belongs to another document')
    await deps.knowledge.publishPage({ actorUserId: userId, organizationId: place.organizationId, pageId: page.id })
  }
}

/** Each checklist as the team's active template, step keys assigned by the template writer. */
export const writeInstalledChecklists = async (
  context: InstallContext,
  checklists: readonly ChecklistItemValue[],
): Promise<void> => {
  for (const checklist of checklists) {
    await createAgentTodoTemplate(context.prisma, {
      agentId: context.agent.id,
      authorType: 'user',
      createdByUserId: context.actor.actor.actorId,
      description: checklist.description,
      name: checklist.name,
      organizationId: context.place.organizationId,
      principalUserId: null,
      proposedByRunId: null,
      status: 'active',
      steps: checklist.steps,
      teamId: context.place.teamId,
    })
  }
}
