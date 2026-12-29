import { readBuilderellaComputers } from '@nessie/executor-manage'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import {
  BuilderellaComputersSchema, DevEnvironmentCreateSchema, DevEnvironmentUpdateSchema, DevEnvironmentsResponseSchema,
  DevPlacementSchema, DevSessionLogQuerySchema, DevWorkListQuerySchema, DevWorkListSchema, GitHubCiQuerySchema,
} from '@nessie/schemas'
import { z } from 'zod'
import { devViewerFor, updateEnvironment } from '../../routes/dev-environments.js'
import { ticketPlacement } from '../../routes/dev-placement.js'
import { ticketDetail, ticketLog } from '../../routes/dev-work.js'
import { DevAccessError, devEnvironments } from '../../services/dev-environments.js'
import { readDevWork } from '../../services/dev-work.js'
import { withGitHubCiConnection } from '../../services/github-ci-connection.js'
import { readGitHubCi, searchGitHubCiRepositories, type GitHubCiToolCall } from '../../services/github-ci-tools.js'
import type { McpToolDefinition } from '../tool-context.js'
import { change, read } from './dev-access.js'

const id = z.string().uuid()
const task = { taskId: id }
const placement = z.object({ ...task, ...DevPlacementSchema.shape }).strict()
const environment = z.discriminatedUnion('action', [
  DevEnvironmentCreateSchema.extend({ action: z.literal('create') }),
  DevEnvironmentUpdateSchema.extend({ action: z.literal('update'), environmentId: id }),
  z.object({ action: z.literal('delete'), environmentId: id }).strict(),
])
const repositoryQuery = z.string().trim().min(2).max(200)
const ci = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('connection') }).strict(),
  z.object({ mode: z.literal('repositories'), query: repositoryQuery }).strict(),
  GitHubCiQuerySchema.extend({ mode: z.literal('pull_requests') }).strict(),
])

export const devWorkTools: McpToolDefinition[] = [
  read({
    name: 'nessie_dev_work_list', title: 'List Dev tickets',
    description: 'List open or finished Dev tickets, their stages and waiting requests. Continue with nextCursor.',
    inputSchema: DevWorkListQuerySchema.shape, strictInput: true,
  }, async ({ deps, actor }, input) => {
    const query = DevWorkListQuerySchema.parse(input)
    const resolver = createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing)
    try {
      return DevWorkListSchema.parse(await readDevWork(deps.prisma, resolver, actor,
        await deps.taskVisibilityFor(actor), query))
    } catch (error) {
      if (error instanceof RangeError) return { error: 'Invalid work cursor.' }
      throw error
    }
  }),
  read({
    name: 'nessie_dev_work_get', title: 'Read a Dev ticket',
    description: 'Read stage, waits, sessions, token use by role, model and effort, and events. Set includeBuilds '
      + 'for build evidence. Use nessie_dev_placement_get for eligible computers.',
    inputSchema: { ...task, includeBuilds: z.boolean().optional() }, strictInput: true,
  }, async ({ deps, actor }, input, context) => {
    const taskId = id.parse(input.taskId)
    const detail = await ticketDetail(deps, actor, taskId, input.includeBuilds === true)
    if (!detail) return { error: 'NOT_FOUND' }
    const location = await context.getTask(taskId)
      ? await ticketPlacement(deps, actor, taskId, actor.actor.actorId, null) : null
    const url = await context.teamUrl?.('/dev/work/' + taskId, null)
    return { ...detail, ...(location && 'placement' in location ? { placement: location.placement } : {}),
      ...(url ? { url } : {}) }
  }),
  read({
    name: 'nessie_dev_session_log_get', title: 'Read a ticket’s T3 session log',
    description: 'Read 20 linked T3 entries by default. Use olderCursor for before or newestCursor for after.',
    inputSchema: { sessionId: id, ...DevSessionLogQuerySchema.shape,
      limit: DevSessionLogQuerySchema.shape.limit.removeDefault().default(20) }, strictInput: true,
  }, async ({ deps, actor }, { sessionId, ...query }) =>
    ticketLog(deps, actor, id.parse(sessionId), DevSessionLogQuerySchema.parse(query))),
  read({
    name: 'nessie_dev_placement_get', title: 'Check where a ticket can run',
    description: 'Read the ticket’s platform, pinned computer and eligible alternatives.',
    inputSchema: task, strictInput: true,
  }, async ({ deps, actor }, input, context) => {
    const taskId = id.parse(input.taskId)
    if (!await context.getTask(taskId)) return { error: 'NOT_FOUND' }
    return ticketPlacement(deps, actor, taskId, actor.actor.actorId, null)
  }),
  change({
    name: 'nessie_dev_placement_set', title: 'Set where a ticket should run',
    description: 'Set platform and pin. Null clears either. A pin wins. Running sessions stay where they are.',
    inputSchema: placement.shape, strictInput: true,
  }, async ({ deps, actor }, input, context) => {
    const { taskId, ...update } = placement.parse(input)
    if (!await context.getTask(taskId)) return { error: 'NOT_FOUND' }
    return ticketPlacement(deps, actor, taskId, actor.actor.actorId, update)
  }),
  read({
    name: 'nessie_dev_environments_list', title: 'List Dev environments',
    description: 'Read T3 connections and Dev registrations in the selected team.',
    inputSchema: {}, strictInput: true,
  }, async ({ deps, actor }) => {
    const { viewer, error } = await devViewerFor(deps.prisma, actor)
    if (!viewer) return { error }
    const resolver = createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing)
    return DevEnvironmentsResponseSchema.parse(await devEnvironments(deps.prisma, resolver, viewer))
  }),
  change({
    name: 'nessie_dev_environment_write', title: 'Manage a Dev environment',
    description: 'Create by instanceId, update or delete by environmentId. Create/update need machineId or null.',
    inputSchema: { action: z.enum(['create', 'update', 'delete']), environmentId: id.optional(),
      ...DevEnvironmentCreateSchema.partial().shape },
    effectForInput: input => input.action === 'delete' ? 'delete' : 'write', strictInput: true,
  }, async ({ deps, actor }, input, context) => {
    const body = environment.safeParse(input)
    if (!body.success) return { error: 'INVALID_INPUT', issues: body.error.issues }
    const data = body.data
    const request: Parameters<typeof updateEnvironment>[4] = data.action === 'create' ? data
      : data.action === 'update'
      ? { action: data.action, id: data.environmentId, machineId: data.machineId }
      : { action: data.action, id: data.environmentId }
    const { viewer, error } = await devViewerFor(deps.prisma, actor)
    if (!viewer) return { error }
    const resolver = createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing)
    try {
      return await updateEnvironment(deps.prisma, resolver, actor, viewer, request, context.realtime)
        ?? { deleted: true }
    } catch (failure) {
      if (failure instanceof DevAccessError) return { error: failure.code }
      throw failure
    }
  }),
  read({
    name: 'nessie_dev_ci_get', title: 'Check GitHub CI',
    description: 'Check connection, search repositories by query or read pull requests for repositories.',
    inputSchema: { mode: z.enum(['connection', 'repositories', 'pull_requests']), query: repositoryQuery.optional(),
      ...GitHubCiQuerySchema.partial().shape },
    openWorld: true, strictInput: true,
  }, async ({ deps, actor }, input) => {
    const result = ci.safeParse(input)
    if (!result.success) return { error: 'INVALID_INPUT', issues: result.error.issues }
    const data = result.data
    const secretResolver = createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing)
    const query = data.mode === 'repositories'
      ? (call: GitHubCiToolCall) => searchGitHubCiRepositories(call, data.query)
      : data.mode === 'pull_requests' ? (call: GitHubCiToolCall) => readGitHubCi(call, data) : undefined
    try {
      const response = await withGitHubCiConnection<unknown>({ prisma: deps.prisma, actor, secretResolver }, query)
      return data.mode === 'connection' ? response.connection
        : response.result ?? { error: 'GITHUB_CI_CONNECTION_REQUIRED' }
    } catch (error) {
      console.warn('Paired Dev GitHub CI request failed', error instanceof Error ? error.name : 'Unknown')
      return { code: 'GITHUB_CI_UNAVAILABLE', error: 'GitHub CI is unavailable. Check the connection in Dev.' }
    }
  }),
  read({
    name: 'nessie_dev_builderella_fleets_list', title: 'List Builderella fleets',
    description: 'Find computers connected to Builderella. Open the controller in Dev for interactive actions.',
    inputSchema: {}, strictInput: true,
  }, async ({ deps, actor }) => BuilderellaComputersSchema.parse(await readBuilderellaComputers(deps.prisma, actor))),
]
