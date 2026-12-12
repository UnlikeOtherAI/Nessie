import type { Prisma, PrismaClient } from '@prisma/client'
import { type TeamInterface } from '@nessie/schemas'
import {
  AgentPackageSchema,
  type AgentPackage,
  type AgentPackagePlacement,
} from '@nessie/schemas/agent-packages'

import { builtInAgentPackages, findBuiltInAgentPackage } from './built-in.js'

/*
 * What teams are offered (docs/standards/agent-templates.md → "What a team is
 * offered"). One rule, read by the store shelf, the Sub-agents tab, every hire
 * and every tool: the version a platform superuser published under a key,
 * else the definition of that key that ships with Nessie. A working copy
 * nobody published is never offered.
 */

type Db = PrismaClient | Prisma.TransactionClient

export type LiveAgentPackage = {
  package: AgentPackage
  /** `published`: a version published on this installation. `shipped`: the definition in Nessie's code. */
  source: 'published' | 'shipped'
}

export type StoredAgentTemplateRelease = {
  id: string
  number: number
  package: unknown
  digest: string
  reviewId: string
  publishedBy: string
  publishedAt: string
}

export const parseAgentTemplateReleases = (value: unknown): StoredAgentTemplateRelease[] => {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is StoredAgentTemplateRelease =>
    Boolean(item && typeof item === 'object'
      && typeof (item as Record<string, unknown>).id === 'string'
      && typeof (item as Record<string, unknown>).number === 'number'))
}

export const publishedReleaseOf = (
  row: { publishedReleaseId: string | null; releases: unknown } | null | undefined,
): StoredAgentTemplateRelease | null => {
  if (!row?.publishedReleaseId) return null
  return parseAgentTemplateReleases(row.releases).find((r) => r.id === row.publishedReleaseId) ?? null
}

/** A stored package this build can no longer read is treated as absent, never as a crash on every shelf. */
export const readStoredAgentPackage = (value: unknown): AgentPackage | null => {
  const parsed = AgentPackageSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export const resolveLiveAgentPackage = async (db: Db, key: string): Promise<LiveAgentPackage | null> => {
  const row = await db.agentTemplate.findUnique({
    select: { publishedReleaseId: true, releases: true }, where: { key },
  })
  const release = publishedReleaseOf(row)
  const published = release ? readStoredAgentPackage(release.package) : null
  if (published) return { package: published, source: 'published' }
  const builtIn = findBuiltInAgentPackage(key)
  return builtIn ? { package: builtIn, source: 'shipped' } : null
}

/** Every package offered in one place, built-ins first in their shelf order, then what was added here. */
export const listLiveAgentPackages = async (
  db: Db,
  filter: { interface?: TeamInterface; placement: AgentPackagePlacement },
): Promise<LiveAgentPackage[]> => {
  const rows = await db.agentTemplate.findMany({
    orderBy: { createdAt: 'asc' },
    select: { key: true, publishedReleaseId: true, releases: true },
    where: { publishedReleaseId: { not: null } },
  })
  const published = new Map<string, AgentPackage>()
  for (const row of rows) {
    const release = publishedReleaseOf(row)
    const pkg = release ? readStoredAgentPackage(release.package) : null
    if (pkg) published.set(row.key, pkg)
  }
  const builtInKeys = new Set(builtInAgentPackages().map((pkg) => pkg.key))
  const live: LiveAgentPackage[] = [
    ...builtInAgentPackages().map((pkg): LiveAgentPackage => {
      const override = published.get(pkg.key)
      return override ? { package: override, source: 'published' } : { package: pkg, source: 'shipped' }
    }),
    ...[...published.entries()].filter(([key]) => !builtInKeys.has(key))
      .map(([, pkg]): LiveAgentPackage => ({ package: pkg, source: 'published' })),
  ]
  return live.filter(({ package: pkg }) => pkg.placement === filter.placement
    && (filter.interface === undefined || pkg.interface === filter.interface))
}
