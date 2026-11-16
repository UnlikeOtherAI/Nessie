import { loadConfig } from '@nessie/config'
import { canReadSpace } from '@nessie/knowledge'
import { captureThought, filingForKind } from '@nessie/memory'
import { getStoreApp } from '@nessie/mcp-manage'
import { loadLedgerIdentitySettings } from '@nessie/runtime'
import {
  createAgentStoreAppNeedsResolver,
  ledgerAgentModelCatalogRequestHeaders,
  type AgentStoreCatalogueDeps,
  type AgentStoreMemorySeedDeps,
} from '@nessie/team-admin'

import { fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveKnowledgeAccessViewers } from './knowledge-access-viewers.js'
import { createWorkerNativeKnowledgeProvider } from './knowledge-provider.js'

// Read once, exactly as `api/src/routes/agent-store.ts` reads it: whether this
// deployment signs Ledger calls is never a per-call decision.
const ledgerSigningConfigured = loadLedgerIdentitySettings() !== null

/**
 * The store's dependencies as a run supplies them, mirroring
 * `createAgentStoreDeps` in the API route: the same App Store read, the same
 * model catalogue access `agent_create` passes, the run's file service, and
 * the Documents-home check read through the requesting person's own viewer.
 *
 * Its knowledge provider writes without the run's consumed basis: a hire
 * writes a listing's published text into a new agent's home, which the
 * install route writes with an empty basis. Folding in what this
 * conversation happened to read would restrict the new agent's own
 * instructions to its reader, and a team agent's colleagues could not run it.
 */
export const createWorkerAgentStoreDeps = (context: BuiltinToolRuntimeContext): AgentStoreCatalogueDeps => {
  const knowledge = createWorkerNativeKnowledgeProvider(context)
  return {
    canReadAgentDocumentsHome: async (actor, agentId) => {
      const home = await context.prisma.knowledgeSpace.findFirst({
        select: { id: true },
        where: { deletedAt: null, organizationId: actor.tenant.organizationId, ownerAgentId: agentId },
      })
      // The route reads an agent with no home the same way: nothing to refuse.
      if (!home) return true
      const [space, access] = await Promise.all([
        knowledge.getSpace(actor.tenant.organizationId, home.id),
        resolveKnowledgeAccessViewers(context),
      ])
      return space !== null && canReadSpace(space, access.viewer)
    },
    files: fileServiceFor(context.prisma),
    knowledge,
    ledgerSigningConfigured,
    modelCatalogue: async (actor) => ({
      config: loadConfig().model,
      ...(process.env.LEDGER_PUBLIC_URL ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL } : {}),
      requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
        actorContext: actor, ledgerIdentity: context.ledgerIdentity,
      }),
      subscriptionSecrets: context.subscriptionSecrets ?? null,
    }),
    resolveAppNeeds: createAgentStoreAppNeedsResolver((actor, catalogueKey) =>
      getStoreApp(context.prisma, actor, catalogueKey)),
  }
}

/** The run's own thought writer for the store's post-install step; none configured loads nothing. */
export const workerAgentStoreMemorySeedDeps = (context: BuiltinToolRuntimeContext): AgentStoreMemorySeedDeps => {
  const capture = context.memoryCaptureConfig ?? null
  return {
    capture: capture
      ? ({ kind, ...thought }) => captureThought({ ...filingForKind(kind), ...thought }, capture)
      : null,
    embedMany: capture ? (texts, usage) => capture.modelClient.embedMany(texts, { usage }) : null,
  }
}
