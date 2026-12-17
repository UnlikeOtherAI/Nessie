import type { Prisma } from '@prisma/client'
import type { WorkflowCursor } from '@nessie/schemas'

/** Resolve model and effort from the selected team's configured, visible
 * agents and actual participant receipts. An ambiguous provider is unknown. */
export async function workflowModelContext(db: Prisma.TransactionClient,
  scope: { teamId: string; organizationId: string }, steps: WorkflowCursor['results'],
  unitId?: string, agentId?: string) {
  const rows = await db.agent.findMany({
    where: { ...scope, visibility: 'team', systemManaged: false, deletedAt: null },
    select: { id: true, provider: true, model: true, effort: true },
  })
  const preferred = rows.find(a => a.id === agentId)
  const recorded = new Map<string, string>()
  const upstream: Record<string, string[]> = {}
  for (const [id, step] of Object.entries(steps)) {
    const values = Array.isArray(step.output) ? step.output : [step.output]
    for (const output of values) {
      if (!output || output.workUnit && unitId && output.workUnit !== unitId) continue
      for (const item of Array.isArray(output.reviews) ? output.reviews : [output]) {
        if (!item?.model || !(item.family ?? item.provider)) continue
        recorded.set(item.model, item.family ?? item.provider)
        ;(upstream[id] ??= []).push(item.model)
      }
    }
  }
  const matches = (name: string) => name === 'inherit' ? preferred ? [preferred] : [] : rows.filter(a => a.model === name)
  const unique = (values: (string | null)[]) => new Set(values).size === 1 ? values[0] ?? undefined : undefined
  return {
    family: (model: string) => recorded.get(model) ?? unique(matches(model).map(row => row.provider)),
    effort: (model: string) => unique(matches(model).map(row => row.effort)) ?? preferred?.effort ?? 'inherit',
    quota: () => 'unknown' as const, upstream,
  }
}
