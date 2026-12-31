import { specialistSourceIds } from './dev-ticket-audience.js'
import { isFableModel } from './dev-ticket-model-role.js'
import { createHash } from 'node:crypto'
import { readTicketPublishers, readTicketWorkspaces, ticketWorkspaceSchema,
  ticketWorkspaceRepository as repository } from '@nessie/executor-manage'
import type { Prisma } from '@prisma/client'
import { readRepositorySource, repositoryVerified } from '@nessie/schemas'
import { z } from 'zod'
import { DevPlatformSchema, canonicalExecutorJson } from '@nessie/schemas'
import { devT3ChoiceId, devT3Readiness, DevT3ProjectUnlisted, safeDevT3Field,
  validateDevT3Selection, type DevT3Client } from '@nessie/mcp-manage'
import type { EncryptionKeyRingInput } from '@nessie/runtime'

const id = z.string().uuid()
const field = z.string().min(1).max(200).refine(value => value.trim() === value && safeDevT3Field(value))
const labels = z.array(z.string().regex(/^[\w.+@/-]{1,80}$/)).max(64)
export const workspaceSchema = ticketWorkspaceSchema(field)
export type TicketWorkspace = Omit<z.infer<typeof workspaceSchema>, 'isolation' | 'publisherTokenFile' | 'ticketOrigin'> & {
  isolation: 'stock' | 'dedicated_branch_only'; publisherTokenFile?: string; ticketOrigin?: string
}
export type WorkspaceScope = Pick<TicketWorkspace, 'organizationId' | 'teamId' | 'projectId'>
type RegisteredWorkspace = { id: string; machineId: string | null }
export type WorkspaceReader = (scope: WorkspaceScope,
  granted?: readonly RegisteredWorkspace[]) => Promise<TicketWorkspace[]>
const configuredRoutes: WorkspaceReader = async scope => {
  const rows = await readTicketWorkspaces(workspaceSchema)
  return rows.filter(row => row.organizationId === scope.organizationId && row.teamId === scope.teamId
    && row.projectId === scope.projectId)
}

// The verified repository webhook is a project binding, never a publishing
// credential. Stock routes discover their project and catalogue through T3.
export const ticketWorkspaces = (db: Prisma.TransactionClient): WorkspaceReader => async (scope, granted) => {
  const { organizationId, teamId, projectId } = scope
  const restricted = await db.devTicketIsolation.findMany({
    select: { machineId: true, projectId: true, environmentId: true, host: true, repositoryId: true },
  })
  if (restricted.some(r => r.projectId === projectId)) return []
  const configured = await configuredRoutes(scope)
  const [triggers, environments] = await Promise.all([
    db.agentTrigger.findMany({ where: { type: 'webhook', scopeProjectId: projectId, agent: { organizationId, deletedAt: null },
      enabled: true, status: 'active', targetChannel: { organizationId, projectId } }, select: { config: true } }),
    granted ?? db.devEnvironment.findMany({ where: { organizationId, teamId, instanceId: { not: null } },
      select: { id: true, machineId: true } }),
  ])
  const routes = granted
    ? configured.filter(route => granted.some(env => env.id === route.environmentId)) : [...configured]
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
  return routes.filter(route => !restricted.some(r => r.machineId === route.machineId
    || r.environmentId === route.environmentId
    || r.host === route.repository.host && r.repositoryId === route.repository.repositoryId))
}

/** GitHub keeps the numeric ID when a repository is renamed or moves to another owner, so its paths use that ID.
 * Forgejo has no address by ID. */
export const repositoryRoot = (repo: TicketWorkspace['repository']) =>
  repo.provider === 'github' ? '/repositories/' + repo.repositoryId : '/repos/' + repo.repository

/** Gives an admitted stock route its repository token. Writers are bound to the route without it, so an operator
 * can add, rotate or remove a token while sessions run. */
export async function withPublisher(route: TicketWorkspace): Promise<TicketWorkspace> {
  if (route.isolation !== 'stock') return route
  const row = (await readTicketPublishers()).find(r => r.organizationId === route.organizationId
    && r.teamId === route.teamId && r.projectId === route.projectId && r.host === route.repository.host
    && r.repositoryId === route.repository.repositoryId)
  return row ? { ...route, publisherTokenFile: row.publisherTokenFile, ticketOrigin: row.ticketOrigin } : route
}

type ProjectReader = Pick<DevT3Client, 'projectRead'>
const PROJECT_READ_CONCURRENCY = 4

export async function mapBounded<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  let failed = false
  const run = async () => {
    while (!failed && next < items.length) {
      const index = next++
      try {
        results[index] = await worker(items[index]!)
      } catch (error) {
        failed = true
        throw error
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run))
  return results
}

export const routeExpectedRepository = (route: Pick<TicketWorkspace, 'repository'>) => {
  const [owner, repository] = route.repository.repository.split('/')
  return owner && repository ? { host: route.repository.host, owner, repository } : undefined
}

export const routesExpectedRepositories = (routes: readonly Pick<TicketWorkspace, 'repository'>[]) =>
  routes.flatMap(route => {
    const expected = routeExpectedRepository(route)
    return expected ? [expected] : []
  })

export async function matchingProjects(route: TicketWorkspace, client: ProjectReader, ids: string[]) {
  if (route.isolation !== 'stock') return [route]
  const [owner, name] = route.repository.repository.split('/')
  const expected = { host: route.repository.host, owner: owner!, repository: name! }
  const checked = await mapBounded(ids, PROJECT_READ_CONCURRENCY, async id => {
    try {
      const project = await client.projectRead(id, expected)
      return project.id === id && project.repositoryMatches ? { ...route, t3ProjectId: project.id } : null
    } catch (error) {
      if (error instanceof DevT3ProjectUnlisted) return null
      throw error
    }
  })
  return checked.filter((item): item is TicketWorkspace => item !== null)
}

export async function approvedT3Projects(routes: TicketWorkspace[], client: ProjectReader, ids: string[]) {
  const matches = new Map<string, { id: string; title: string; host: string }>()
  for (const route of routes) {
    const candidates = route.t3ProjectId ? ids.filter(id => id === route.t3ProjectId) : ids
    for (const match of await matchingProjects({ ...route, isolation: 'stock' }, client, candidates)) {
      matches.set(match.t3ProjectId, { id: match.t3ProjectId, title: match.repository.repository,
        host: match.repository.host })
    }
  }
  return [...matches.values()]
}

export const digest = (value: unknown) => createHash('sha256').update(canonicalExecutorJson(value)).digest('hex')
const byOptionId = (left: { id: string }, right: { id: string }) =>
  left.id < right.id ? -1 : left.id === right.id ? 0 : 1
const selection = z.object({
  choiceId: field, model: field, effort: field.refine(text => text.length <= 64).optional(), options: z.array(z.object({
    id: field, value: z.union([field, z.boolean()]),
  }).strict()).max(32).default([]),
}).strict()
const ordered = <T extends z.infer<typeof selection>>(choice: T) =>
  ({ ...choice, options: [...choice.options].sort(byOptionId) })
export const writerSelection = selection.extend({ pinAccount: z.literal(true).optional() })
  .transform(choice => ordered(choice))
export const startArgs = z.object({
  workUnitId: id.optional(),
  taskId: id, environmentId: id, t3ProjectId: field, requestKey: id, role: z.literal('implementer'),
  title: z.string().trim().min(1).max(300), message: z.string().trim().min(1).max(20_000),
  modelSelection: writerSelection, alternatives: z.array(selection.transform(ordered)).max(8).default([]),
  selectionReason: z.string().trim().min(1).max(300), observedAt: z.string().datetime().optional(),
  workspaceStrategy: z.object({ type: z.literal('worktree') }).strict(),
  platform: DevPlatformSchema.optional(), requires: labels.default([]),
  coordination: z.enum(['ui', 'backend']).optional(), sourceDelegationIds: specialistSourceIds.optional(),
  projectGroup: z.literal(false).optional(), requireEnvironment: z.literal(true).optional(),
}).strict()
export type StartArgs = z.infer<typeof startArgs>
export type Choice = z.infer<typeof writerSelection>
type Catalogue = Awaited<ReturnType<DevT3Client['capabilities']>>
export const choiceScope = (route: TicketWorkspace, encryption: EncryptionKeyRingInput) => ({
  environmentId: route.environmentId, organizationId: route.organizationId, teamId: route.teamId, encryption,
})
export const providersFor = (route: TicketWorkspace, capabilities: Catalogue) => route.isolation === 'stock'
  ? capabilities.providers.flatMap(p => p ? [p.providerInstanceId] : []) : route.providers
export function offeredModels(route: TicketWorkspace, capabilities: Catalogue, encryption: EncryptionKeyRingInput,
  modelOffset?: number) {
  const scope = choiceScope(route, encryption)
  const instances = new Map(providersFor(route, capabilities).map(id => [devT3ChoiceId(scope, id), id]))
  const providers = devT3Readiness(scope, capabilities, new Date(), null).choices
    .filter(row => instances.has(row.choiceId) && ['no_reported_constraint', 'no_adapter'].includes(row.status))
    .map(row => ({ ...row, models: row.models.filter(model => !isFableModel(model.model)) }))
  let seenModels = 0
  const choices = (modelOffset === undefined ? providers.slice(0, 8) : providers).flatMap(row => {
    const start = modelOffset === undefined ? 0 : modelOffset - seenModels
    seenModels += row.models.length
    if (modelOffset !== undefined && (start < 0 || start >= row.models.length)) return []
    // A focused page contains one model, so its identity fits even if options are unusually large.
    const wire = capabilities.providers.find(p => p?.providerInstanceId === instances.get(row.choiceId))
    return [{ choiceId: row.choiceId, driver: row.driverKind,
      ...(modelOffset === undefined && row.models.length > 25 ? { modelsOmitted: row.models.length - 25 } : {}),
      models: row.models.slice(start, modelOffset === undefined ? 25 : start + 1).map(m => {
        const options = wire?.models.find(model => model?.id === m.model)?.options ?? []
        return { model: m.model, effortOptionId: m.effortOptionId, efforts: m.efforts,
          options: options.flatMap(option => option && safeDevT3Field(option.id)
            ? [{ id: option.id, values: option.values.filter(v => typeof v !== 'string' || safeDevT3Field(v)).slice(0, 32) }]
            : []).slice(0, 16) }
      }) }]
  })
  const total = providers.reduce((sum, row) => sum + row.models.length, 0)
  return { choices,
    choicesOmitted: modelOffset === undefined && providers.length > 8 ? providers.length - 8 : undefined,
    nextModelOffset: modelOffset !== undefined && modelOffset + 1 < total ? modelOffset + 1 : undefined }
}

export type EquivalentAccount = { choice: Choice; instance: string; driver: string }
export async function verifyChoice(route: TicketWorkspace, client: DevT3Client,
  input: Pick<StartArgs, 'environmentId' | 't3ProjectId' | 'selectionReason'>, choice: Choice, encryption: EncryptionKeyRingInput,
  compare?: (accounts: EquivalentAccount[], hostDriverCount: number) => Choice | void) {
  if (isFableModel(choice.model)) throw new Error('Fable is reserved for the design specialist.')
  const [owner, name] = route.repository.repository.split('/')
  const [project, capabilities] = await Promise.all([
    client.projectRead(input.t3ProjectId, { host: route.repository.host, owner: owner!, repository: name! }),
    client.capabilities(),
  ])
  if (!project.repositoryMatches) throw new Error('The T3 project does not match the approved repository.')
  const at = new Date()
  const scope = choiceScope(route, encryption)
  const report = devT3Readiness(scope, capabilities, at, null)
  const check = (option: Choice) =>
    validateWorkspaceChoice(route, capabilities, project.id, input, option, encryption, at, report)
  const selected = check(choice)
  const hostDriverCount = capabilities.providers.filter(p => p?.driverKind === selected.driver).length
  if (compare && ['codex', 'claudeAgent'].includes(selected.driver)) {
    const accounts: EquivalentAccount[] = [
      { instance: selected.modelSelection.instanceId, driver: selected.driver, choice },
    ]
    for (const instance of providersFor(route, capabilities)) {
      if (instance === selected.modelSelection.instanceId) continue
      const other = { ...choice, choiceId: devT3ChoiceId(scope, instance) }
      if (!report.choices.some(p => p.choiceId === other.choiceId && p.driverKind === selected.driver)) continue
      try {
        const peer = check(other)
        if (peer.driver === selected.driver) accounts.push({ instance, driver: peer.driver, choice: other })
      } catch { /* This account cannot run the same model and options. */ }
    }
    const replacement = compare(accounts, hostDriverCount)
    if (replacement) {
      if (!accounts.some(account => account.choice === replacement)) throw new Error('Account unavailable.')
      return { ...check(replacement), hostDriverCount }
    }
  }
  return { ...selected, hostDriverCount }
}

// Compare accounts against the very same project and provider catalogue that
// validated the selected model. A second network read could race a sign-out.
function validateWorkspaceChoice(route: TicketWorkspace, capabilities: Catalogue, projectId: string,
  input: Pick<StartArgs, 'environmentId' | 't3ProjectId' | 'selectionReason'>, choice: Choice,
  encryption: EncryptionKeyRingInput, at: Date, report: ReturnType<typeof devT3Readiness>) {
  const scope = choiceScope(route, encryption)
  const provider = report.choices.find(p => p.choiceId === choice.choiceId)
  const model = provider?.models.find(m => m.model === choice.model)
  const optionEffort = choice.options.find(o => o.id === model?.effortOptionId)
  const effort = choice.effort ?? optionEffort?.value
  const checked = validateDevT3Selection({ environmentId: input.environmentId, t3ProjectId: input.t3ProjectId,
    choiceId: choice.choiceId, reason: input.selectionReason, model: choice.model,
    ...(typeof effort === 'string' ? { effort } : {}), observedAt: report.observedAt },
  { ...report, projectConfirmed: projectId === route.t3ProjectId, t3ProjectId: route.t3ProjectId }, at)
  if (!checked.catalogMatch) throw new Error(checked.refusal)
  const matches = providersFor(route, capabilities).filter(id => devT3ChoiceId(scope, id) === choice.choiceId)
  const instanceId = matches[0]
  if (!instanceId || matches.length !== 1 || !provider || !model || provider.status === 'unknown') {
    throw new Error('Provider is unavailable or outside this workspace.')
  }
  const options = [...choice.options]
  if (choice.effort !== undefined) {
    if (!model.effortOptionId || optionEffort) throw new Error('Select one advertised effort option.')
    options.push({ id: model.effortOptionId, value: choice.effort })
    options.sort(byOptionId)
  }
  const wire = capabilities.providers.find(p => p?.providerInstanceId === instanceId)
    ?.models.find(m => m?.id === choice.model)
  const seen = new Set<string>()
  for (const option of options) {
    const entries = wire?.options?.filter(o => o?.id === option.id) ?? []
    if (seen.has(option.id) || entries.length !== 1 || !entries[0]?.values.includes(option.value)
      || option.id === model.effortOptionId && typeof option.value !== 'string') {
      throw new Error('Unsupported or ambiguous model option.')
    }
    seen.add(option.id)
  }
  return { modelSelection: { instanceId, model: choice.model, options }, driver: provider.driverKind,
    checkedAt: checked.checkedAt, effort: effort ?? null }
}
