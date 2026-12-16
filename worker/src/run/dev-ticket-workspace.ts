import { specialistSourceIds } from './dev-ticket-audience.js'
import { isFableModel } from './dev-ticket-model-role.js'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Prisma } from '@prisma/client'
import { readRepositorySource, repositoryVerified } from '@nessie/schemas'
import { z } from 'zod'
import { DevPlatformSchema, RepositorySetupSchema, canonicalExecutorJson } from '@nessie/schemas'
import { devT3ChoiceId, devT3Readiness, safeDevT3Field, validateDevT3Selection, type DevT3Client } from '@nessie/mcp-manage'
import type { EncryptionKeyRingInput } from '@nessie/runtime'

const id = z.string().uuid()
const field = z.string().min(1).max(200).refine(value => value.trim() === value && safeDevT3Field(value))
const labels = z.array(z.string().regex(/^[\w.+@/-]{1,80}$/)).max(64)
const repository = RepositorySetupSchema.pick({ provider: true, host: true, repository: true }).extend({
  repositoryId: z.string().regex(/^[1-9]\d{0,18}$/), base: z.string().regex(/^[\w-]+(?:\/[\w-]+)*$/),
  draft: z.boolean(), publisher: z.string().regex(/^[\w.-]{1,128}$/),
}).strict()

// This is an operator-owned allowlist on the worker, independent of caller input,
// the personal T3 connection and the webhook setup credential. Never send file paths to T3.
export const workspaceSchema = z.object({
  organizationId: id, teamId: id, projectId: id, environmentId: id, machineId: id, t3ProjectId: field,
  quotaSources: z.record(field, field).optional(),
  revision: id, repository, providers: z.array(field).min(1).max(64), installed: labels,
  isolation: z.literal('dedicated_branch_only'), publisherTokenFile: z.string().min(1),
  ticketOrigin: z.string().url().refine(value => {
    const url = new URL(value)
    return url.protocol === 'https:' && value === url.origin
  }),
}).strict()
export type TicketWorkspace = Omit<z.infer<typeof workspaceSchema>, 'isolation' | 'publisherTokenFile' | 'ticketOrigin'> & {
  isolation: 'stock' | 'dedicated_branch_only'; publisherTokenFile?: string; ticketOrigin?: string
}
export type WorkspaceScope = Pick<TicketWorkspace, 'organizationId' | 'teamId' | 'projectId'>
export type WorkspaceReader = (scope: WorkspaceScope) => Promise<TicketWorkspace[]>
const configuredRoutes: WorkspaceReader = async scope => {
  const path = process.env.NESSIE_TICKET_WORKSPACES_FILE
  if (!path) return []
  try {
    const rows = workspaceSchema.array().max(512).parse(JSON.parse(await readFile(path, 'utf8')))
    return rows.filter(row => row.organizationId === scope.organizationId && row.teamId === scope.teamId
      && row.projectId === scope.projectId)
  } catch { throw new Error('Ticket workspace policy is unavailable.') }
}

// The verified repository webhook is a project binding, never a publishing
// credential. Stock routes discover their project and catalogue through T3.
export const ticketWorkspaces = (db: Prisma.TransactionClient): WorkspaceReader => async scope => {
  const { organizationId, teamId, projectId } = scope
  const restricted = await db.devTicketIsolation.findMany({
    where: { OR: [{ projectId }, { organizationId, teamId }] },
    select: { projectId: true, environmentId: true, host: true, repositoryId: true },
  })
  if (restricted.some(r => r.projectId === projectId)) return []
  const configured = await configuredRoutes(scope)
  const [triggers, environments] = await Promise.all([
    db.agentTrigger.findMany({ where: { type: 'webhook', scopeProjectId: projectId, agent: { organizationId, deletedAt: null },
      enabled: true, status: 'active', targetChannel: { organizationId, projectId } }, select: { config: true } }),
    db.devEnvironment.findMany({ where: { organizationId, teamId, instanceId: { not: null } },
      select: { id: true, machineId: true } }),
  ])
  const routes: TicketWorkspace[] = [...configured]
  for (const { config } of triggers) {
    const source = readRepositorySource(config)
    if (!source || source.teamId !== teamId || source.projectId !== projectId || !repositoryVerified(source)) continue
    const { repositoryId, repository: slug, provider, host, base } = source
    const repo = repository.safeParse({ repositoryId, repository: slug, provider, host, base, draft: true,
      publisher: source.actor })
    if (!repo.success) continue
    for (const env of environments) {
      if (!env.machineId || routes.some(r => r.environmentId === env.id && r.repository.host === host
        && r.repository.repositoryId === repositoryId)) continue
      routes.push({ organizationId, teamId, projectId, machineId: env.machineId, environmentId: env.id,
        revision: source.generation, t3ProjectId: '', repository: repo.data, providers: [], installed: [], isolation: 'stock' })
    }
  }
  return routes.filter(route => !restricted.some(r => r.environmentId === route.environmentId
    || r.host === route.repository.host && r.repositoryId === route.repository.repositoryId))
}

export async function matchingProjects(route: TicketWorkspace, client: DevT3Client, ids: string[]) {
  if (route.isolation !== 'stock') return [route]
  const [owner, name] = route.repository.repository.split('/')
  const result = []
  for (const id of ids) {
    const project = await client.projectRead(id, { host: route.repository.host, owner: owner!, repository: name! })
    if (project.repositoryMatches) result.push({ ...route, t3ProjectId: project.id })
  }
  return result
}

export const digest = (value: unknown) => createHash('sha256').update(canonicalExecutorJson(value)).digest('hex')
export const writerSelection = z.object({
  choiceId: field, model: field, options: z.array(z.object({
    id: field, value: z.union([field, z.boolean()]),
  }).strict()).max(32).default([]),
}).strict().transform(choice => ({ ...choice, options: [...choice.options].sort((a, b) =>
  a.id < b.id ? -1 : a.id === b.id ? 0 : 1) }))
export const startArgs = z.object({
  taskId: id, environmentId: id, t3ProjectId: field, requestKey: id, role: z.literal('implementer'),
  title: z.string().trim().min(1).max(300), message: z.string().trim().min(1).max(20_000),
  modelSelection: writerSelection, alternatives: z.array(writerSelection).max(8).default([]),
  selectionReason: z.string().trim().min(1).max(300), observedAt: z.string().datetime().optional(),
  workspaceStrategy: z.object({ type: z.literal('worktree') }).strict(),
  platform: DevPlatformSchema.optional(), requires: labels.default([]),
  coordination: z.enum(['ui', 'backend']).optional(), sourceDelegationIds: specialistSourceIds.optional(),
}).strict()
export type StartArgs = z.infer<typeof startArgs>
export type Choice = z.infer<typeof writerSelection>
type Catalogue = Awaited<ReturnType<DevT3Client['capabilities']>>
export const choiceScope = (route: TicketWorkspace, encryption: EncryptionKeyRingInput) => ({
  environmentId: route.environmentId, organizationId: route.organizationId, teamId: route.teamId, encryption,
})
export const providersFor = (route: TicketWorkspace, capabilities: Catalogue) => route.isolation === 'stock'
  ? capabilities.providers.flatMap(p => p ? [p.providerInstanceId] : []) : route.providers
export function offeredModels(route: TicketWorkspace, capabilities: Catalogue, encryption: EncryptionKeyRingInput) {
  const scope = choiceScope(route, encryption)
  const allowed = new Set(providersFor(route, capabilities).map(provider => devT3ChoiceId(scope, provider)))
  return devT3Readiness(scope, capabilities, new Date(), null).choices
    .filter(row => allowed.has(row.choiceId) && ['no_reported_constraint', 'no_adapter'].includes(row.status))
    .slice(0, 8).map(row => ({ choiceId: row.choiceId, driver: row.driverKind,
      models: row.models.filter(model => !isFableModel(model.model)).slice(0, 25).map(m => ({
        model: m.model, effortOptionId: m.effortOptionId,
        efforts: m.efforts })) }))
}

export async function verifyChoice(route: TicketWorkspace, client: DevT3Client,
  input: Pick<StartArgs, 'environmentId' | 't3ProjectId' | 'selectionReason'>, choice: Choice, encryption: EncryptionKeyRingInput) {
  if (isFableModel(choice.model)) throw new Error('Fable is reserved for the design specialist.')
  const scope = choiceScope(route, encryption)
  const [owner, name] = route.repository.repository.split('/')
  const [project, capabilities] = await Promise.all([
    client.projectRead(input.t3ProjectId, { host: route.repository.host, owner: owner!, repository: name! }),
    client.capabilities(),
  ])
  if (!project.repositoryMatches) throw new Error('The T3 project does not match the approved repository.')
  const at = new Date()
  const report = devT3Readiness(scope, capabilities, at, null)
  const provider = report.choices.find(p => p.choiceId === choice.choiceId)
  const model = provider?.models.find(m => m.model === choice.model)
  const effort = choice.options.find(o => o.id === model?.effortOptionId)?.value
  const checked = validateDevT3Selection({ environmentId: input.environmentId, t3ProjectId: input.t3ProjectId,
    choiceId: choice.choiceId, reason: input.selectionReason, model: choice.model,
    ...(typeof effort === 'string' ? { effort } : {}), observedAt: report.observedAt },
  { ...report, projectConfirmed: project.id === route.t3ProjectId, t3ProjectId: route.t3ProjectId }, at)
  if (!checked.catalogMatch) throw new Error(checked.refusal)
  const matches = providersFor(route, capabilities).filter(id => devT3ChoiceId(scope, id) === choice.choiceId)
  const instanceId = matches[0]
  if (!instanceId || matches.length !== 1 || !provider || !model || provider.status === 'unknown') {
    throw new Error('Provider is unavailable or outside this workspace.')
  }
  const wire = capabilities.providers.find(p => p?.providerInstanceId === instanceId)
    ?.models.find(m => m?.id === choice.model)
  const seen = new Set<string>()
  for (const option of choice.options) {
    const entries = wire?.options?.filter(o => o?.id === option.id) ?? []
    if (seen.has(option.id) || entries.length !== 1 || !entries[0]?.values.includes(option.value)
      || option.id === model.effortOptionId && typeof option.value !== 'string') {
      throw new Error('Unsupported or ambiguous model option.')
    }
    seen.add(option.id)
  }
  return { modelSelection: { instanceId, model: choice.model, options: choice.options }, driver: provider.driverKind,
    checkedAt: checked.checkedAt, effort: effort ?? null }
}
