import { createMcpSecretResolver } from '@nessie/mcp-manage'

import { createKnowledgeAccess } from '../../../routes/knowledge-base-access.js'
import type { RouteDeps } from '../../../routes/types.js'
import { checkPolicy } from '../../policy.js'
import { customerViewer, deepCrmConnectionFor, resolveCustomerProvider } from '../customer-provider-resolution.js'
import { createRemoteSourceFor } from '../import-sources/remote-sources.js'
import type { CustomerImportDeps } from './deps.js'
import { CustomerImportError } from './errors.js'

export const createCustomerImportDeps = (deps: RouteDeps, allowPairedAccess = false): CustomerImportDeps => {
  const knowledge = createKnowledgeAccess(deps)
  const secretResolver = createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing)
  return { prisma: deps.prisma, encryption: deps.encryptionKeyRing,
    modelClient: deps.sharedModelClient, textModel: deps.sharedModelClient,
    remoteSourceFor: createRemoteSourceFor({
      prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing, secretResolver,
    }),
    source: { prisma: deps.prisma, fileService: deps.fileService, allowPairedAccess, accessFor: async (actor) => {
      if (!(await checkPolicy(deps.prisma, actor, 'knowledge_page', 'read')).allowed) {
        throw new CustomerImportError(403, 'IMPORT_SOURCE_DENIED', 'Documents access is not permitted.')
      }
      const viewer = await knowledge.buildViewer(actor)
      const disclosureViewer = knowledge.buildDisclosureViewer(viewer)
      if (!disclosureViewer) throw new CustomerImportError(403, 'IMPORT_SOURCE_DENIED', 'Live source access could not be established.')
      return { prisma: deps.prisma, organizationId: actor.tenant.organizationId, actorType: 'user', viewer, disclosureViewer }
    } },
    providerFor: (authority, actor) => resolveCustomerProvider({ authority,
      viewer: customerViewer(actor, actor.actionContext.requestId), secretResolver,
      deepCrm: deepCrmConnectionFor(deps) }),
  }
}
