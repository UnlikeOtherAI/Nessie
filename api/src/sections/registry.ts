import { API_SECTION_NAMES, type ApiSectionName } from '../contracts/api-sections.js'
import type { FastifyInstance } from 'fastify'
import { ServerConfigurationError } from '../lib/server-context.js'
import type { SectionContext } from './context.js'

type SectionModule = { registerSection: (app: FastifyInstance, context: SectionContext) => void }

const API_SECTIONS = {
  identity: () => import('./identity/index.js'),
  messaging: () => import('./messaging/index.js'),
  agents: () => import('./agents/index.js'),
  tasks: () => import('./tasks/index.js'),
  knowledge: () => import('./knowledge/index.js'),
  comms: () => import('./comms/index.js'),
  workflows: () => import('./workflows/index.js'),
  executors: () => import('./executors/index.js'),
  integrations: () => import('./integrations/index.js'),
  inference: () => import('./inference/index.js'),
  'billing-platform': () => import('./billing-platform/index.js'),
  finance: () => import('./finance/index.js'),
  tables: () => import('./tables/index.js'),
} satisfies Record<ApiSectionName, () => Promise<SectionModule>>

export function parseEnabledApiSections(value: string | undefined): ReadonlySet<ApiSectionName> | null {
  if (value === undefined) return null
  const selected = new Set<ApiSectionName>()
  for (const item of value.split(',')) {
    const name = item.trim().toLowerCase()
    if (!Object.hasOwn(API_SECTIONS, name)) {
      throw new ServerConfigurationError(`Unknown NESSIE_API_SECTIONS entry. Choose from ${API_SECTION_NAMES.join(', ')}.`)
    }
    selected.add(name as ApiSectionName)
  }
  return selected
}

export function registerApiSections(
  app: FastifyInstance, context: SectionContext, selected: ReadonlySet<ApiSectionName> | null,
): void {
  for (const name of API_SECTION_NAMES) {
    if (selected && !selected.has(name)) continue
    app.register(async scope => {
      scope.addHook('onRoute', route => {
        if (route.url.startsWith('/api/v1/') && route.url.split('/')[3] !== name) {
          throw new Error(`Section ${name} cannot register ${route.url}`)
        }
      })
      const section = await API_SECTIONS[name]()
      section.registerSection(scope, context)
    })
  }
}
