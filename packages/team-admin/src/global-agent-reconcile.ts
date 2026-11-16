import type { PrismaClient } from '@prisma/client'

import { ensureGlobalAgent } from './global-agent-bootstrap.js'
import { listGlobalAgentBlueprints } from './global-agent-blueprints.js'

export type GlobalAgentReconcileSummary = {
  /** Existing system-managed rows the blueprints were re-applied to. */
  agentsReapplied: number
  /** Home conversations whose label was corrected to the blueprint's name. */
  homesRelabelled: number
}

/**
 * Re-applies every global agent blueprint to the rows that already exist, at
 * deploy time (`api/src/db/reconcile-cli.ts`).
 *
 * Bootstrap writes a blueprint to its rows only when it runs for somebody —
 * sign-in, a team switch, opening a home, a handoff. A run reads the stored
 * row (`worker/src/run/execute/run-context.ts` selects `name` and
 * `systemPrompt`; `prompt.ts` sends the stored `systemPrompt` as AGENTS.md),
 * so a message posted into an already-open home after a deploy ran on the
 * previous name and instructions until that person next signed in, and every
 * other person's home kept its old label. This closes that window for every
 * blueprint change, not one rename.
 *
 * Only organisations that already hold a row are touched: a blueprint is
 * never provisioned here, so this creates nothing bootstrap would not. Each
 * row goes through `ensureGlobalAgent`, the bootstrap's own writer, under its
 * per-organisation advisory lock and per-agent policy lock, so it serialises
 * with a sign-in doing the same and a second run changes nothing. A home's
 * label is the one field corrected on it: the rest of a home is repaired by
 * the bootstrap for its own person.
 */
export const reconcileGlobalAgentBlueprints = async (
  prisma: PrismaClient,
  /** Narrows the walk to these organisations; the deploy passes none and walks them all. */
  options: { organizationIds?: readonly string[] } = {},
): Promise<GlobalAgentReconcileSummary> => {
  let agentsReapplied = 0
  let homesRelabelled = 0
  for (const blueprint of listGlobalAgentBlueprints()) {
    const rows = await prisma.agent.findMany({
      distinct: ['organizationId'],
      select: { organizationId: true },
      where: {
        systemSlug: blueprint.slug,
        organizationId: options.organizationIds ? { in: [...options.organizationIds] } : { not: null },
      },
    })
    for (const row of rows) {
      const organizationId = row.organizationId
      if (organizationId === null) continue
      try {
        await ensureGlobalAgent(prisma, blueprint, organizationId)
      } catch (error) {
        // An organisation deleted while the deploy walks them takes its row
        // with it; that is not a failed deploy. Anything else is.
        const present = await prisma.organization.findUnique({ select: { id: true }, where: { id: organizationId } })
        if (present) throw error
        continue
      }
      agentsReapplied += 1
      // The home key names its blueprint and organisation first
      // (`globalAgentHomeKey`): `gagent:<slug>:<organisation>:<person>:<team>`.
      const relabelled = await prisma.channel.updateMany({
        data: { label: blueprint.name },
        where: {
          dmKey: { startsWith: `gagent:${blueprint.slug}:${organizationId}:` },
          label: { not: blueprint.name },
          organizationId,
          systemChannelType: 'system_agent',
        },
      })
      homesRelabelled += relabelled.count
    }
  }
  return { agentsReapplied, homesRelabelled }
}
