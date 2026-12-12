import type { PrismaClient } from '@prisma/client'
import { TOOL_CATALOG_NAME } from '@nessie/runtime'
import type { createCatalogDispatch } from './catalog-dispatch.js'

type Dispatch = ReturnType<typeof createCatalogDispatch>

const setupRequired = {
  correctable: true as const,
  inputSummary: '',
  output: JSON.stringify({ code: 'GOAL_SETUP_REQUIRED', requiredOperation: 'create_goal' }),
  success: false,
}

/** Only the persisted Goal binding opens ordinary tools on an explicit Set goal turn. */
export const gateExplicitGoalDispatch = (
  prisma: Pick<PrismaClient, 'run'>,
  runId: string,
  dispatch: Dispatch,
  normalizeToolName: (name: string) => string,
): Dispatch => {
  const admitted = async (requested: string, args: Record<string, unknown>): Promise<boolean> => {
    const name = normalizeToolName(requested)
    if (name === 'create_goal') return true
    // Catalogue metadata can clarify the request. A local-computers server
    // inspection can read external state, so it waits for the Goal binding.
    if (name === TOOL_CATALOG_NAME && !(args['action'] === 'open'
      && args['capabilityId'] === 'local-computers' && typeof args['server'] === 'string')) return true
    const run = await prisma.run.findUnique({ where: { id: runId }, select: { goalOwnerId: true } })
    return Boolean(run?.goalOwnerId)
  }
  return {
    executeTool: async (name, args, callId, signal) =>
      await admitted(name, args)
        ? dispatch.executeTool(name, args, callId, signal) : setupRequired,
    prepareTool: async (name, args, callId) =>
      await admitted(name, args)
        ? dispatch.prepareTool(name, args, callId)
        : { execute: async () => setupRequired, kind: 'execute' as const },
  }
}
