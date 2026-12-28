import { z } from 'zod'
import { devT3Connection, type DevT3Client } from '@nessie/mcp-manage'
import { offeredModels, type TicketWorkspace, type WorkspaceReader } from './dev-ticket-workspace.js'
import { monitorProvider, planTicketLaunch } from './dev-ticket-placement.js'
import type { TicketWriter } from './dev-ticket-writer.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

export type ReviewRequest = { id: string; ctx: BuiltinToolRuntimeContext }
const choice = z.object({ model: z.string(), effort: z.string() })
const requestPolicy = z.object({
  choices: z.array(choice).min(1), excluded: z.array(z.string()), prompt: z.string(),
  group: z.string().uuid(), distinct: z.boolean(), mode: z.enum(['warn', 'block']),
})
const selection = z.object({
  provider: z.string(), model: z.string(), instanceId: z.string(), version: z.string(),
  options: z.array(z.object({ id: z.string(), value: z.union([z.boolean(), z.string()]) })),
  warnings: z.array(z.string()),
})

/** Separate participant slots never attest the ticket's ordinary delivery
 * policy. Freeze the selected slot before launch, including on lost replies. */
export async function selectWorkflowReview(request: ReviewRequest, writer: TicketWriter, client: DevT3Client,
  route: TicketWorkspace, routes: WorkspaceReader, policy: { provider: string; model: string; versionId: string }) {
  const { ctx, id } = request
  const { prisma, executorCommandEncryptionSecret: encryption } = ctx
  if (!writer.workUnitId || !encryption || !writer.prHead) throw new Error('WORKFLOW_REVIEW_UNAVAILABLE')
  const [record] = await prisma.$queryRaw<{ policy: unknown; selection: unknown }[]>`
    SELECT policy, selection FROM workflow_review_requests
    WHERE request_key = ${id}::uuid AND writer_id = ${writer.id}::uuid
      AND work_unit_id = ${writer.workUnitId}::uuid AND head_sha = ${writer.prHead}`
  if (!record) throw new Error('WORKFLOW_REVIEW_UNAVAILABLE')
  const spec = requestPolicy.parse(record.policy)
  const restore = (data: unknown) => {
    const result = selection.parse(data)
    if (result.version !== policy.versionId) throw new Error('WORKFLOW_REVIEW_POLICY_CHANGED')
    return { ...result, prompt: spec.prompt }
  }
  if (record.selection) return restore(record.selection)
  const catalogue = offeredModels(route, await client.capabilities(), encryption).choices
  // A sibling can freeze its selection while placement reads the live
  // catalogue. At most one new sibling per retry, with 16 slots total.
  for (let attempt = 0; attempt < 16; attempt++) {
    const siblings = await prisma.$queryRaw<{ selection: unknown }[]>`
      SELECT selection FROM workflow_review_requests WHERE work_unit_id = ${writer.workUnitId}::uuid
        AND request_key <> ${id}::uuid AND policy->>'group' = ${spec.group} AND selection IS NOT NULL`
    const exclusions = spec.mode === 'block' ? {
      families: spec.excluded, models: spec.distinct ? siblings.map(row => selection.parse(row.selection).model) : [],
    } : undefined
    const options = spec.choices.flatMap(({ model, effort }) => {
      // Inherit prefers the configured delivery model, then a compatible entry
      // of the approved workspace catalogue when that preference violates policy.
      if (model === 'inherit') {
        const offered = catalogue.flatMap(p => p.models.flatMap(m => {
          if (effort !== 'inherit' && (!m.effortOptionId || !m.efforts.includes(effort))) return []
          const family = monitorProvider(p.driver)
          if (exclusions?.families.includes(family) || exclusions?.models.includes(m.model)) return []
          return [{ choiceId: p.choiceId, model: m.model,
            preferred: family === policy.provider && m.model === policy.model,
            options: m.effortOptionId && effort !== 'inherit' ? [{ id: m.effortOptionId, value: effort }] : [] }]
        }))
        const selected = offered.find(o => o.preferred) ?? offered[0]
        return selected ? [{ choiceId: selected.choiceId, model: selected.model, options: selected.options }] : []
      }
      const name = model
      const matches = catalogue.filter(p => p.models.some(m => m.model === name
        && (effort === 'inherit' || m.effortOptionId && m.efforts.includes(effort))))
      const source = matches[0]
      const option = source?.models.find(m => m.model === name)?.effortOptionId
      if (!source || matches.some(p => p.driver !== source.driver)
        || effort !== 'inherit' && !option) throw new Error('REVIEW_MODEL_UNAVAILABLE')
      return { choiceId: source.choiceId, model: name, options: option && effort !== 'inherit' ? [{ id: option, value: effort }] : [] }
    })
    if (!options.length) throw new Error('NO_COMPATIBLE_REVIEW_MODEL')
    const plan = await planTicketLaunch(ctx, {
      taskId: writer.taskId, environmentId: route.environmentId, t3ProjectId: writer.intent.t3ProjectId, requestKey: id,
      title: 'Review', role: 'implementer', selectionReason: 'Workflow review', message: spec.prompt,
      modelSelection: options[0]!, alternatives: options.slice(1), requires: [], workspaceStrategy: { type: 'worktree' },
    }, route, await routes(route), devT3Connection, false, exclusions, true)
    const provider = monitorProvider(plan.checked.driver)
    const chosen = plan.checked.modelSelection
    const result = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${spec.group}, 839))`
      const others = await tx.$queryRaw<{ selection: unknown }[]>`
        SELECT selection FROM workflow_review_requests WHERE work_unit_id = ${writer.workUnitId}::uuid
          AND request_key <> ${id}::uuid AND policy->>'group' = ${spec.group} AND selection IS NOT NULL`
      const warnings: string[] = []
      if (spec.distinct && others.some(row => selection.parse(row.selection).model === chosen.model))
        warnings.push('DISTINCT_MODELS')
      if (spec.excluded.includes(provider)) warnings.push('CROSS_FAMILY')
      if (spec.mode === 'block' && warnings.length) {
        if (others.length > siblings.length) return null
        throw new Error(warnings.join(','))
      }
      const value = { ...chosen, provider, version: policy.versionId, warnings }
      const [locked] = await tx.$queryRaw<{ selection: unknown }[]>`
        UPDATE workflow_review_requests SET selection = coalesce(selection, ${JSON.stringify(value)}::jsonb)
        WHERE request_key = ${id}::uuid AND head_sha = ${writer.prHead} RETURNING selection`
      return restore(locked?.selection)
    })
    if (result) return result
  }
  throw new Error('NO_COMPATIBLE_REVIEW_MODEL')
}
