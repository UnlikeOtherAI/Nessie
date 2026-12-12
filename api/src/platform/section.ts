import type { FastifyInstance } from 'fastify'
import type { SweepLockPool } from '@nessie/db'

import { ServerConfigurationError } from '../lib/server-context.js'

/**
 * The 11 canonical bounded-context API sections ready to be split into
 * independent servers (`docs/standards/api-modular-architecture.md`).
 */
export const API_SECTION_NAMES = [
  'identity',
  'messaging',
  'agents',
  'tasks',
  'knowledge',
  'comms',
  'workflows',
  'executors',
  'integrations',
  'inference',
  'billing-platform',
] as const

export type ApiSectionName = (typeof API_SECTION_NAMES)[number]

const API_SECTION_NAME_SET: ReadonlySet<string> = new Set(API_SECTION_NAMES)

/** Canonical URL prefix for a section: `/api/v1/<section>`. */
export const apiSectionBasePath = <TName extends ApiSectionName>(
  name: TName,
): `/api/v1/${TName}` => `/api/v1/${name}`

/**
 * Contract every modular API section exports from `sections/<section>/index.ts`.
 *
 * Each section owns:
 * - its canonical `/api/v1/<section>` Fastify prefix,
 * - a narrow dependency selector (`selectDeps`) instead of the monolith `RouteDeps`,
 * - encapsulated route registration (`registerRoutes`),
 * - optional RFC-mandated root routes (`/.well-known/*`, `/mcp`),
 * - optional leader-locked background maintenance sweeps (`startMaintenance`).
 */
export type ApiSectionDefinition<
  TName extends ApiSectionName = ApiSectionName,
  TDeps = unknown,
  TRootDeps = unknown,
> = {
  readonly name: TName
  readonly basePath: `/api/v1/${TName}`
  readonly selectDeps: (rootDeps: TRootDeps) => TDeps
  readonly registerRoutes: (app: FastifyInstance, deps: TDeps) => void | Promise<void>
  readonly registerRootRoutes?: (app: FastifyInstance, deps: TDeps) => void | Promise<void>
  readonly startMaintenance?: (
    deps: TDeps,
    lockPool: SweepLockPool,
  ) => (() => void) | void
}

/** Define a strongly typed modular API section with its canonical `/api/v1/<name>` prefix. */
export const defineApiSection = <
  TName extends ApiSectionName,
  TDeps,
  TRootDeps,
>(spec: {
  name: TName
  selectDeps: (rootDeps: TRootDeps) => TDeps
  registerRoutes: (app: FastifyInstance, deps: TDeps) => void | Promise<void>
  registerRootRoutes?: (app: FastifyInstance, deps: TDeps) => void | Promise<void>
  startMaintenance?: (deps: TDeps, lockPool: SweepLockPool) => (() => void) | void
}): ApiSectionDefinition<TName, TDeps, TRootDeps> => ({
  ...spec,
  basePath: apiSectionBasePath(spec.name),
})

/**
 * Mount a section onto a Fastify instance under its encapsulated
 * `/api/v1/<section>` prefix. Route modules inside the section declare
 * relative paths only, preventing prefix drift by construction.
 */
export const registerApiSection = async <
  TName extends ApiSectionName,
  TDeps,
  TRootDeps,
>(
  app: FastifyInstance,
  section: ApiSectionDefinition<TName, TDeps, TRootDeps>,
  deps: TDeps,
): Promise<void> => {
  await app.register(
    async (scopedApp) => {
      await section.registerRoutes(scopedApp, deps)
    },
    { prefix: section.basePath },
  )
  if (section.registerRootRoutes) {
    await section.registerRootRoutes(app, deps)
  }
}

/**
 * Parse `NESSIE_API_SECTIONS` (e.g. `inference` or `inference,billing-platform`).
 *
 * Returns `null` when unset/blank (boot the full modular monolith). Throws
 * `ServerConfigurationError` on any unknown section name so misconfigured
 * split deployments fail loud at startup.
 */
export const parseEnabledApiSections = (
  rawValue: string | undefined = process.env.NESSIE_API_SECTIONS,
): ReadonlySet<ApiSectionName> | null => {
  if (!rawValue || rawValue.trim().length === 0) return null
  const requested = rawValue
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0)
  if (requested.length === 0) return null

  const invalid = requested.filter((name) => !API_SECTION_NAME_SET.has(name))
  if (invalid.length > 0) {
    throw new ServerConfigurationError(
      `Unknown NESSIE_API_SECTIONS value(s): ${invalid.join(', ')}. `
      + `Valid sections: ${API_SECTION_NAMES.join(', ')}.`,
    )
  }
  return new Set(requested as ApiSectionName[])
}
