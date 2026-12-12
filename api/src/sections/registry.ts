import type { FastifyInstance } from 'fastify'
import type { SweepLockPool } from '@nessie/db'

import type { RouteDeps } from '../routes/types.js'
import {
  registerApiSection,
  type ApiSectionDefinition,
  type ApiSectionName,
} from '../platform/section.js'
import { agentsSection } from './agents/index.js'
import { billingPlatformSection } from './billing-platform/index.js'
import { commsSection } from './comms/index.js'
import { executorsSection } from './executors/index.js'
import { identitySection } from './identity/index.js'
import { inferenceSection } from './inference/index.js'
import { integrationsSection } from './integrations/index.js'
import { knowledgeSection } from './knowledge/index.js'
import { messagingSection } from './messaging/index.js'
import { tasksSection } from './tasks/index.js'
import { workflowsSection } from './workflows/index.js'

type RegisteredApiSection = ApiSectionDefinition<ApiSectionName, unknown, RouteDeps>

/**
 * Ordered registry of migrated modular API sections.
 *
 * As each bounded-context section moves under `api/src/sections/<section>/`,
 * register it here so both the modular monolith (`buildApp`) and selective
 * single-section deployments (`NESSIE_API_SECTIONS=<section>`) pick it up
 * automatically.
 */
export const API_SECTIONS: readonly RegisteredApiSection[] = [
  identitySection as RegisteredApiSection,
  commsSection as RegisteredApiSection,
  inferenceSection as RegisteredApiSection,
  agentsSection as RegisteredApiSection,
  billingPlatformSection as RegisteredApiSection,
  executorsSection as RegisteredApiSection,
  integrationsSection as RegisteredApiSection,
  knowledgeSection as RegisteredApiSection,
  messagingSection as RegisteredApiSection,
  tasksSection as RegisteredApiSection,
  workflowsSection as RegisteredApiSection,
]

export const resolveActiveSections = (
  enabledSections: ReadonlySet<ApiSectionName> | null,
): readonly RegisteredApiSection[] =>
  enabledSections === null
    ? API_SECTIONS
    : API_SECTIONS.filter((section) => enabledSections.has(section.name))

/**
 * Register all active modular sections on `app` and start their leader-locked
 * maintenance sweeps. Returns one combined teardown callback.
 */
export const registerApiSections = async (
  app: FastifyInstance,
  rootDeps: RouteDeps,
  options: {
    enabledSections: ReadonlySet<ApiSectionName> | null
    lockPool?: SweepLockPool
  },
): Promise<() => void> => {
  const stopCallbacks: Array<() => void> = []
  for (const section of resolveActiveSections(options.enabledSections)) {
    const sectionDeps = section.selectDeps(rootDeps)
    await registerApiSection(app, section, sectionDeps)
    if (options.lockPool && section.startMaintenance) {
      const stop = section.startMaintenance(sectionDeps, options.lockPool)
      if (stop) stopCallbacks.push(stop)
    }
  }
  return () => {
    for (const stop of stopCallbacks) {
      stop()
    }
  }
}
