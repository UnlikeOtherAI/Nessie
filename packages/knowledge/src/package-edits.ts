import { applyPackageDelta, parseDocumentPackage, type PackageDelta } from '@nessie/schemas'
import { KnowledgeConflictError } from './errors.js'
import { KnowledgePageRevisionConflictError, type KnowledgePageRecord, type KnowledgeProvider,
  type KnowledgePageVersionDisclosureInput } from './types.js'
import type { DocumentLanePublish } from './collaboration/presence.js'

/** Callers admit the page through the ordinary document read/write authority first. */
export const editDocumentPackage = async (
  provider: KnowledgeProvider,
  page: KnowledgePageRecord,
  input: KnowledgePageVersionDisclosureInput & {
    authorId: string
    authorType: 'user' | 'agent'
    delta: PackageDelta
    publish?: DocumentLanePublish
  },
): Promise<KnowledgePageRecord> => {
  if (page.kind !== 'package' || !page.latestVersion?.body) {
    throw new KnowledgeConflictError('This document is not an editable package')
  }
  if (page.revision !== input.delta.revision) throw new KnowledgePageRevisionConflictError(page.revision)
  const content = applyPackageDelta(parseDocumentPackage(page.latestVersion.body), input.delta)
  const updated = await provider.updatePage(page.id, {
    organizationId: page.organizationId,
    authorId: input.authorId,
    authorType: input.authorType,
    expectedRevision: input.delta.revision,
    body: JSON.stringify(content),
    origin: input.authorType === 'agent' ? 'agent_authored' : 'user_authored',
    trust: 'explicitly_confirmed',
    basisScopes: input.basisScopes,
    disclosureSources: input.disclosureSources,
  })
  if (!updated) throw new KnowledgeConflictError('The package is no longer available')
  // A failed advisory notification cannot turn a committed edit into a failed
  // mutation. Reconnect/current-document reads repair missed notifications.
  await input.publish?.('package.changed', {
    pageId: page.id, organizationId: page.organizationId,
    data: { pageId: page.id, revision: updated.revision },
  }).catch(() => undefined)
  return updated
}
