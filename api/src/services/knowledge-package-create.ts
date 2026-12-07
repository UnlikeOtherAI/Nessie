import type { PrismaClient } from '@prisma/client'
import type { KnowledgeProvider, KnowledgeSpaceRecord } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { emitAuditEvent } from './audit.js'
import { importDocumentPackage } from './document-package-archive.js'

export class KnowledgePackageImportError extends Error {
  constructor(cause: unknown) {
    super('The wireframe package could not be imported', { cause })
  }
}

export const createKnowledgePackageFromArchive = async (
  { prisma, provider }: { prisma: PrismaClient; provider: KnowledgeProvider },
  { actor, space, parentPageId, filename, title, bytes, auditRequest }: {
    actor: AuthorizedActionContext; space: KnowledgeSpaceRecord; parentPageId: string | null;
    filename: string; title?: string | undefined; bytes: Buffer;
    auditRequest?: { ipAddress: string; userAgent?: string | undefined } | undefined;
  },
) => {
  let content
  try {
    content = importDocumentPackage(bytes)
  } catch (cause) {
    throw new KnowledgePackageImportError(cause)
  }
  const authorId = actor.actor.actorId
  const page = await provider.createPage({
    organizationId: actor.tenant.organizationId, projectId: space.projectId, spaceId: space.id, parentPageId,
    kind: 'package', title: (title ?? filename).replace(/\.wf\.zip$/iu, '') || 'Wireframe',
    body: JSON.stringify(content), authorId, authorType: actor.actor.actorType === 'agent' ? 'agent' : 'user',
    createdBy: authorId,
  })
  await emitAuditEvent(prisma, { actorContext: actor, action: 'kb.page.created',
    resourceType: 'knowledge_page', resourceId: page.id, outcome: 'success',
    metadata: { spaceId: space.id, kind: 'package', importedFrom: 'wf.zip' }, ...auditRequest })
  return page
}
