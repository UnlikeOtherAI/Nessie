import type { FastifyInstance } from 'fastify'
import { createAgentMemoriesDeps } from '../routes/agent-memories.js'
import { createSpreadsheetRouteContext } from '../routes/knowledge-spreadsheets-context.js'
import type { RouteDeps } from '../routes/types.js'
import { createDashboardCredentialStore } from '../services/dashboard-runtime.js'
import { createClientsRuntime, type ClientOptions } from './comms/runtime.js'

export type SectionOptions = ClientOptions & { modelApiKey: string }

/** Construct each shared collaborator once per app, only if a selected section uses it. */
export function createSectionContext(app: FastifyInstance, deps: RouteDeps, options: SectionOptions) {
  let clients: ReturnType<typeof createClientsRuntime> | undefined
  let memories: ReturnType<typeof createAgentMemoriesDeps> | undefined
  let spreadsheet: ReturnType<typeof createSpreadsheetRouteContext> | undefined
  let dashboard: ReturnType<typeof createDashboardCredentialStore> | undefined
  return {
    deps,
    modelApiKey: options.modelApiKey,
    get clients() { return clients ??= createClientsRuntime(app, deps, options) },
    get memories() { return memories ??= createAgentMemoriesDeps(deps) },
    get spreadsheetContext() { return spreadsheet ??= createSpreadsheetRouteContext(deps) },
    get dashboardCredentials() {
      return dashboard ??= createDashboardCredentialStore(deps.prisma, deps.encryptionKeyRing)
    },
  }
}

export type SectionContext = ReturnType<typeof createSectionContext>
