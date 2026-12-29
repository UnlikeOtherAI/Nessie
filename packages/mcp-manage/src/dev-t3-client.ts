import { z } from 'zod'
import type { GitHubRepository } from './github-repository.js'
import { isT3GroupAction, t3OrganizeCall, T3ThreadGroupSchema, T3ThreadOrganizeSchema, t3RemoteMatches,
  type T3ThreadGroup, type T3ThreadOrganize } from '@nessie/schemas'
import { randomUUID } from 'node:crypto'
import { backgroundActivity, reviewerActivity, reviewerList, ticketReviewers } from './dev-t3-subagents.js'
import { pullWatchEvidence } from './dev-t3-pull-watch.js'
import type { McpToolResult } from '@nessie/mcp-client'
import { isRejectedMcpCredential } from './mcp-credential-health.js'
import { safeDevT3Field } from './dev-t3-fields.js'

const id = z.string().min(1).max(200)
// T3 nests the ids of the run, turn and tool call in an activity item's id. An approval's id passes 400 characters.
const itemId = z.string().min(1).max(2048)
const position = z.number().int().nonnegative().safe()
const runStatus = z.enum(['preparing', 'queued', 'starting', 'running', 'waiting',
  'completed', 'interrupted', 'failed', 'cancelled', 'rolled_back'])
const threadStatus = z.union([runStatus, z.literal('idle')])
const project = z.object({ id, title: z.string().max(200) })
// T3 sends full catalogues for some drivers. These are wire limits, not display limits.
const wireString = z.string().min(1).max(8192)
const optionValue = z.union([wireString, z.boolean()])
const modelOption = z.object({
  id: wireString, values: z.array(optionValue).max(1024), default: optionValue.optional(),
})
const provider = z.object({
  providerInstanceId: wireString, driverKind: wireString, canRunChildTask: z.boolean(),
  constraints: z.array(z.string().max(8192)).max(128), omittedModels: position.optional(),
  models: z.array(z.object({ id: wireString, favorite: z.boolean().optional(),
    options: z.array(modelOption.nullable().catch(null)).max(256).optional() }).nullable().catch(null)).max(4096),
})
export function uniqueT3Records<T>(items: (T | null)[], id: (item: T) => string) {
  const seen = new Set<string>()
  const ambiguous = new Set<string>()
  for (const item of items) {
    if (!item) continue
    const key = id(item)
    if (seen.has(key)) ambiguous.add(key)
    seen.add(key)
  }
  return items.filter((item): item is T => !!item && id(item).length <= 200 && !ambiguous.has(id(item)))
}

const selectionOption = z.object({ id: wireString, value: optionValue })
const selectionOptions = z.union([z.array(selectionOption).max(256),
  z.record(z.string(), z.unknown()).transform(map => Object.entries(map).flatMap(([key, raw]) => {
    const option = selectionOption.safeParse({ id: key.trim(), value: typeof raw === 'string' ? raw.trim() : raw })
    return option.success ? [option.data] : []
  }))])
const missingProject = z.object({ code: z.literal('invalid_request'), message: z.literal('The project was not found.') })

export class DevT3ProjectUnlisted extends Error {}

const thread = z.object({
  threadId: id, projectId: id, title: z.string(), status: threadStatus,
  movedTo: z.object({ environmentId: id, threadId: id }).nullish(),
  archived: z.boolean(), settled: z.boolean(), pendingRequestCount: position,
  settledAt: z.string().datetime().nullish(), snoozedUntil: z.string().datetime().nullish(),
  pinned: z.boolean().optional(), group: T3ThreadGroupSchema.optional().transform(group =>
    group && { ...group, ...(group.icon && 'color' in group.icon ? { color: group.icon.color } : {}) }),
  blockedOnThreadWait: z.boolean().nullish(),
  pendingBackgroundTasks: z.array(z.unknown()).nullish(),
  readOnly: z.literal(true).nullish(), snoozed: z.boolean().optional(),
  branch: id.nullish(), worktreePath: z.string().max(4096).nullish(), parentThreadId: id.nullish(),
  relationshipToParent: z.string().nullish(),
  latestRunId: id.nullish(), activeRunId: id.nullish(),
  pullRequests: z.array(z.object({ url: z.string().max(1024), state: z.string().nullish() })).nullish(),
  providerInstanceId: id, model: z.string(), updatedAt: z.string().datetime(), link: z.string().optional(),
}).and(pullWatchEvidence)
type ThreadActivity = Pick<z.infer<typeof thread>, 'status' | 'activeRunId' | 'pendingRequestCount'
  | 'blockedOnThreadWait'> & { pendingBackgroundTasks?: boolean | null }

export function t3WorkInFlight(value: ThreadActivity) {
  return Boolean(value.blockedOnThreadWait || value.pendingBackgroundTasks)
}

export function t3TurnBusy(value: ThreadActivity) {
  return Boolean(value.activeRunId || value.pendingRequestCount || t3WorkInFlight(value)
    || ['preparing', 'queued', 'starting', 'running', 'waiting'].includes(value.status))
}

// Delegated activity can contain a twice-encoded Unicode request ID. Keep
// this wire bound separate from IDs accepted for answering a request.
const activityId = z.string().min(1).max(8192)
const timeline = z.object({
  itemId: activityId, messageId: activityId.nullish(), runId: id.nullish(), sourceThreadId: activityId,
  subagentId: activityId.nullish().catch(null),
  position, visibility: z.enum(['local', 'inherited', 'synthetic']),
  creationSource: z.string().nullish(), createdBy: z.string().nullish(),
  type: z.string(), status: z.enum(['idle', 'pending', 'running', 'waiting', 'completed', 'failed',
    'cancelled', 'interrupted']), title: z.string().nullable(), text: z.string().max(20_000).nullable(),
  textTruncated: z.boolean(), updatedAt: z.string().datetime(),
})
const outputs = {
  t3_project_list: z.object({ projects: z.array(project).max(200), nextCursor: position.nullable() }),
  t3_project_read: z.object({ id, defaultModelSelection: z.object({
    instanceId: id, model: id, options: selectionOptions.nullish(),
  }).nullable().optional().catch(undefined) }),
  orchestrator_capabilities: z.object({
    providers: z.array(provider.nullable().catch(null)).max(512), omittedProviders: position.optional(),
  }),
  t3_environment_read: z.object({ environmentId: id, label: z.string(), serverVersion: z.string() }),
  t3_thread_launch: z.object({ threadId: id, projectId: id, link: z.string().optional(),
    modelSelection: z.object({ instanceId: id, model: id, options: selectionOptions.optional() }), runId: id.nullable(),
    status: runStatus.nullable(), executedModel: id.nullish().catch(undefined),
    executedEffort: id.nullish().catch(undefined) }),
  t3_thread_send: z.object({ threadId: id, runId: id, messageId: id, status: runStatus,
    delivery: z.enum(['started', 'queued', 'steered', 'restarted']) }),
  t3_thread_configure: z.object({ threadId: id,
    modelSelection: z.object({ instanceId: id, model: id, options: selectionOptions.optional() }),
    runtimeMode: z.string().optional(), interactionMode: z.string().optional() }),
  t3_thread_read: z.object({ thread, recentRuns: z.array(z.object({
    runId: id, status: runStatus, startedAt: z.string().datetime().nullable(),
    providerInstanceId: id, model: id, effort: id.nullish(),
    executedModel: id.nullish().catch(undefined), executedEffort: id.nullish().catch(undefined),
  })).max(50).optional(), items: z.array(timeline).max(100),
    nextPosition: position.nullable(), hasMore: z.boolean() }).transform(({ thread: raw, ...page }) => {
    const { pendingBackgroundTasks, ...t } = raw
    const waiting = t.activeRunId === null && t.status === 'waiting' ? page.recentRuns : undefined
    return { ...page, thread: { ...t, ...backgroundActivity(pendingBackgroundTasks, t.latestRunId, waiting) } }
  }),
  t3_thread_wait: z.object({ threadId: id, runId: id.nullable(), status: threadStatus, timedOut: z.boolean() }),
  t3_thread_organize: z.object({ sequence: position }),
  t3_thread_group: z.object({ sequence: position }),
  t3_thread_list: z.object({ projectId: id, threads: z.array(z.object({
    threadId: id, title: z.string(), projectId: id, parentThreadId: id.nullish(),
    relationshipToParent: z.string().nullish(),
  })).max(100), nextCursor: position.nullable() }),
  t3_thread_interrupt: z.object({ threadId: id, runId: id.nullable(),
    status: z.enum(['no_active_run', 'interrupt_requested', 'completed', 'failed', 'cancelled',
      'interrupted', 'rolled_back']) }),
}

export class DevT3Error extends Error {
  constructor(readonly state: 'signed_out' | 'unreachable' | 'invalid_response') {
    super(`T3 Code: ${state}`)
  }
}

// Only explicit preflight errors prove that no launch was accepted.
// A timeout, malformed success or orchestration failure is always ambiguous.
export class DevT3Refusal extends Error {
  constructor(readonly code: string) { super('T3 refused the operation: ' + code) }
}
const refusals = new Set(['invalid_request', 'capability_denied', 'provider_unavailable',
  'model_unavailable', 'runtime_mode_escalation_denied', 'interaction_mode_escalation_denied',
  'thread_credential_required', 'target_required'])
function failureCode(result: McpToolResult) {
  const values: unknown[] = [result.structuredContent]
  for (const part of result.content) {
    const item = z.object({ type: z.literal('text'), text: z.string().max(8192) }).safeParse(part)
    if (!item.success) continue
    try { values.push(JSON.parse(item.data.text)) } catch { /* unstructured failures are ambiguous */ }
  }
  for (const value of values) {
    const body = z.object({ error: z.unknown() }).safeParse(value)
    const error = z.object({ code: z.string(), message: z.string() }).safeParse(body.data?.error ?? value)
    if (error.success) return error.data.code === 'capability_denied'
      && error.data.message === 'Thread groups is off on this machine. The user can turn it on in its Settings → Labs.'
      ? 'groups_disabled' : error.data.code
  }
  return null
}

type Call = (tool: keyof typeof outputs | 't3_pending_request', args: Record<string, unknown>,
  timeoutMs?: number) => Promise<McpToolResult>

/** Only typed operations can reach the transport. Never serialize an upstream error body. */
export class DevT3Client {
  constructor(private readonly call: Call, private readonly onRejected: () => Promise<void>,
    private readonly listsTools?: () => Promise<readonly { name: string }[]>) {}

  /** Whether this Computer offers groups now, without asking why not. */
  offersGroups = async () => Boolean((await this.listsTools?.())?.some(tool => tool.name === 't3_thread_group'))

  async organizeCapabilities() {
    try {
      const tools = await this.listsTools?.()
      const organize = Boolean(tools?.some(tool => tool.name === 't3_thread_organize'))
      const groups = Boolean(tools?.some(tool => tool.name === 't3_thread_group'))
      const version = tools && !groups ? (await this.environment(5_000)).serverVersion : ''
      const [major = 0, minor = 0, patch = 0] = version.replace(/^v/u, '').split(/[.+-]/u).map(Number)
      const hasGroups = major > 0 || minor > 1 || (minor === 1 && patch >= 16)
      return { organize, groups, groupsAvailability: groups ? 'enabled' as const
        : hasGroups ? 'disabled' as const : 'unsupported' as const }
    } catch { throw new DevT3Error('unreachable') }
  }

  private async request<S extends z.ZodTypeAny>(name: keyof typeof outputs | 't3_pending_request',
    args: Record<string, unknown>, schema: S, timeoutMs?: number)
    : Promise<z.output<S>> {
    let result: McpToolResult
    try {
      result = await this.call(name, args, timeoutMs)
    } catch (error) {
      if (isRejectedMcpCredential(error)) {
        await this.onRejected()
        throw new DevT3Error('signed_out')
      }
      throw new DevT3Error('unreachable')
    }
    if (name === 't3_project_read' && result.isError) {
      if (missingProject.safeParse(result.structuredContent).success
        || missingProject.safeParse(result.structuredContent?.error).success) throw new DevT3ProjectUnlisted()
      for (const value of result.content) {
        const parsed = z.object({ type: z.literal('text'), text: z.string().max(4096) }).safeParse(value)
        if (!parsed.success) continue
        const item = parsed.data
        if (item.text === 'The project was not found.') throw new DevT3ProjectUnlisted()
        let detail: unknown
        try { detail = JSON.parse(item.text) } catch { continue }
        if (missingProject.safeParse(detail).success) throw new DevT3ProjectUnlisted()
      }
    }
    if (result.isError) {
      const code = failureCode(result)
      if (code && (name === 't3_thread_launch' && refusals.has(code)
        || name === 't3_thread_send' && ['thread_not_sendable', 'thread_not_found'].includes(code)
        || name === 't3_thread_read' && code === 'thread_not_found'
        || name === 't3_thread_configure'
          && (refusals.has(code) || ['thread_not_found', 'thread_not_writable', 'thread_not_sendable'].includes(code))
        || (name === 't3_thread_organize' || name === 't3_thread_group')
          && (refusals.has(code) || ['thread_not_found', 'thread_not_writable', 'groups_disabled'].includes(code)))) {
        throw new DevT3Refusal(code)
      }
    }
    if (result.isError || result.resultType === 'input_required') throw new DevT3Error('unreachable')
    const parsed = schema.safeParse(result.structuredContent)
    if (!parsed.success) throw new DevT3Error('invalid_response')
    return parsed.data
  }

  environment = (timeoutMs?: number) =>
    this.request('t3_environment_read', {}, outputs.t3_environment_read, timeoutMs)

  capabilities() { return this.request('orchestrator_capabilities', {}, outputs.orchestrator_capabilities) }

  async projectRead(projectId: string, expected?: GitHubRepository & { host?: string }) {
    // Only the comparison leaves this client. A Git remote can contain a
    // credential, a local path or another team's repository.
    const schema = outputs.t3_project_read.extend({
      repositoryIdentity: z.object({
        locator: z.object({ source: z.literal('git-remote'), remoteUrl: wireString }),
      }).nullable().catch(null),
    }).transform(({ repositoryIdentity, ...project }) => {
      const host = expected?.host ?? 'github.com'
      const remote = repositoryIdentity?.locator.remoteUrl
      const repositoryMatches = Boolean(expected && remote
        && t3RemoteMatches(remote, host, `${expected.owner}/${expected.repository}`))
      return { ...project, repositoryMatches }
    })
    const result = await this.request('t3_project_read', { projectId }, schema)
    if (result.id !== projectId) throw new DevT3Error('invalid_response')
    return result
  }

  async projectPreview() {
    const page = await this.request('t3_project_list', { cursor: 0, limit: 50 }, z.object({
      projects: z.array(project.nullable().catch(null)).max(1024), nextCursor: position.nullable(),
    }))
    const projects = uniqueT3Records(page.projects, item => item.id)
      .filter(item => safeDevT3Field(item.id)).slice(0, 50)
    return { projects, projectsTruncated: page.nextCursor !== null || projects.length < page.projects.length }
  }
  async projects() {
    const projects: z.infer<typeof project>[] = []
    let cursor = 0
    while (projects.length < 200) {
      const page = await this.request('t3_project_list', { cursor, limit: Math.min(50, 200 - projects.length) },
        outputs.t3_project_list)
      projects.push(...page.projects)
      if (page.nextCursor === null) break
      if (!page.projects.length || page.nextCursor <= cursor) throw new DevT3Error('invalid_response')
      cursor = page.nextCursor
    }
    return projects.slice(0, 200)
  }

  async launch(args: { projectId: string; clientRequestId: string; title: string; message?: string
    /** Without these T3 uses the project's own model and its checkout. */
    modelSelection?: { instanceId: string; model: string; options?: { id: string; value: string | boolean }[] }
    workspaceStrategy?: { type: 'worktree'; baseRef: string; branch?: string; startFromOrigin: boolean }
      | { type: 'existing_worktree'; worktreePath: string; branch: string }
  }) {
    // Nobody sits beside a ticket session to approve each command. The access its owner gave this
    // connection in T3 Code is the limit: above it T3 refuses before starting anything.
    const start = (runtimeMode: 'full-access' | 'approval-required') =>
      this.request('t3_thread_launch', { ...args, runtimeMode }, outputs.t3_thread_launch)
    const result = await start('full-access').catch(error => {
      if (error instanceof DevT3Refusal && error.code === 'runtime_mode_escalation_denied') return start('approval-required')
      throw error
    })
    if (result.projectId !== args.projectId) throw new DevT3Error('invalid_response')
    return { ...result, observed: t3RunObservation(result) }
  }

  private readonly reviewers = ticketReviewers(
    args => this.request('t3_thread_list', { ...args, includeSubagents: true }, reviewerList, 5000),
    (threadId, itemId, afterPosition) => this.request('t3_thread_read', {
      threadId, view: 'activity', maxCharsPerItem: 50, runLimit: 1,
      ...(afterPosition === undefined ? {} : { afterPosition }), ...(itemId ? { itemId, limit: 1 } : { limit: 100 }),
    }, reviewerActivity, 5000))
  readonly ticketChildren = this.reviewers.current
  readonly priorTicketChildren = this.reviewers.prior
  readonly childApprovalKeys = this.reviewers.approvals

  async read(threadId: string,
    args: { limit: number; beforePosition?: number; afterPosition?: number; messages?: boolean },
    maxCharsPerItem = 20_000, timeoutMs?: number) {
    // The T3 transport only supports afterPosition. For a backwards read,
    // retain a bounded tail while walking forwards, including redacted positions.
    const backwards = args.beforePosition !== undefined
    const read = (after?: number) => this.request('t3_thread_read', {
      threadId, view: args.messages ? 'messages' : 'activity', maxCharsPerItem, runLimit: 50,
      limit: backwards ? 100 : args.limit,
      ...(after === undefined ? {} : { afterPosition: after }),
    }, outputs.t3_thread_read, timeoutMs)
    let page = await read(args.afterPosition)
    let items: typeof page.items = []
    let earlier = false
    for (;;) {
      if (page.thread.threadId !== threadId) throw new DevT3Error('invalid_response')
      items.push(...page.items.filter(row => args.beforePosition === undefined || row.position < args.beforePosition))
      if (items.length > args.limit) { earlier = true; items = items.slice(-args.limit) }
      if (!backwards || !page.hasMore || (page.nextPosition ?? -1) >= args.beforePosition!) break
      if (page.nextPosition === null) throw new DevT3Error('invalid_response')
      const cursor = page.nextPosition
      page = await read(cursor)
      if (page.hasMore && (page.nextPosition ?? -1) <= cursor) throw new DevT3Error('invalid_response')
    }
    return { ...page, earlierPosition: earlier ? items[0]?.position ?? null : null,
      nextPosition: backwards ? items.at(-1)?.position ?? null : page.nextPosition,
      items: items.filter(item => item.sourceThreadId === threadId && item.visibility === 'local') }
  }

  async send(threadId: string, message: string, clientRequestId: string, mode?: 'queue') {
    const result = await this.request('t3_thread_send', { threadId, message, clientRequestId,
      ...(mode ? { mode } : {}) }, outputs.t3_thread_send)
    if (result.threadId !== threadId) throw new DevT3Error('invalid_response')
    return result
  }

  async configure(threadId: string, modelSelection?: {
    instanceId: string; model: string; options?: { id: string; value: string | boolean }[]
  }) {
    const options = modelSelection?.options?.length
      ? Object.fromEntries(modelSelection.options.map(option => [option.id, option.value]))
      : undefined
    const result = await this.request('t3_thread_configure', {
      threadId,
      ...(modelSelection ? {
        modelSelection: {
          instanceId: modelSelection.instanceId,
          model: modelSelection.model,
          ...(options ? { options } : {}),
        },
      } : {}),
    }, outputs.t3_thread_configure)
    if (result.threadId !== threadId) throw new DevT3Error('invalid_response')
    return { ...result, modelSelection: { ...result.modelSelection, options: result.modelSelection.options ?? [] } }
  }

  async pendingQuestions(threadId: string) {
    const result = await this.request('t3_pending_request', { action: 'list', threadId },
      z.object({ requestIds: z.array(itemId).max(100) }))
    return result.requestIds
  }

  async readQuestion(threadId: string, requestId: string) {
    const result = await this.request('t3_pending_request', { action: 'read', threadId, requestId },
      z.object({ requestId: itemId, questions: z.array(z.object({
        id, header: z.string().max(500), question: z.string().max(4000),
        options: z.array(z.object({ label: z.string(), value: z.string().optional(),
          description: z.string().optional(), preview: z.string().optional() })).max(25),
        multiSelect: z.boolean().optional(), allowCustomAnswer: z.boolean().optional(),
        required: z.boolean().optional(), initialAnswer: z.string().optional(),
      })).min(1).max(20) }))
    if (result.requestId !== requestId) throw new DevT3Error('invalid_response')
    return result
  }

  answerQuestion(threadId: string, requestId: string, answers: Record<string, string>) {
    return this.request('t3_pending_request', { action: 'respond', threadId, requestId, answers },
      z.object({ sequence: position }))
  }

  async wait(threadId: string, timeoutMs: number) {
    const result = await this.request('t3_thread_wait', { threadId, timeoutMs: Math.min(30_000, Math.max(1,
      timeoutMs)) },
      outputs.t3_thread_wait)
    if (result.threadId !== threadId) throw new DevT3Error('invalid_response')
    return result
  }

  archive(threadId: string, timeout?: number) {
    return this.request('t3_thread_organize', { threadId, action: 'archive' }, outputs.t3_thread_organize, timeout)
  }

  async prepareOrganize(action: T3ThreadOrganize) {
    if (!this.listsTools) return
    const support = await this.organizeCapabilities()
    if (isT3GroupAction(action.action) && !support.groups) {
      if (!support.organize && support.groupsAvailability === 'disabled') throw new DevT3Refusal('access_too_low')
      throw new DevT3Refusal(support.groupsAvailability === 'disabled' ? 'groups_disabled' : 'groups_unsupported')
    }
    if (!isT3GroupAction(action.action) && !support.organize) throw new DevT3Refusal('access_too_low')
  }

  async organizeThread(threadId: string, action: T3ThreadOrganize, previousGroup?: T3ThreadGroup) {
    const parsed = T3ThreadOrganizeSchema.parse(action)
    const input = parsed.action === 'create_group'
      ? { action: 'group' as const, group: { id: randomUUID(), name: parsed.name } } : parsed
    const call = t3OrganizeCall(threadId, input)
    if (input.action === 'group' && previousGroup && previousGroup.id !== input.group.id) {
      const clear = t3OrganizeCall(threadId, { action: 'ungroup' })
      await this.request(clear.name, clear.arguments, outputs.t3_thread_group, 3_000)
      try { return await this.request(call.name, call.arguments, outputs[call.name], 3_000) }
      catch (error) {
        if (error instanceof DevT3Refusal) {
          // Grouping refuses an assignment over another group. This only restores an empty group.
          const restore = t3OrganizeCall(threadId, { action: 'group', group: previousGroup })
          await this.request(restore.name, restore.arguments, outputs.t3_thread_group, 3_000).catch(() => undefined)
        }
        throw error
      }
    }
    return this.request(call.name, call.arguments, outputs[call.name], 5000)
  }

  /** A launch whose reply was lost. Two sessions can share a title; the issued branch names only one. */
  async findLaunch(projectId: string, title: string, branch: string) {
    const page = await this.request('t3_thread_list', { projectId, titleContains: title, cursor: 0, limit: 50 },
      outputs.t3_thread_list)
    if (page.projectId !== projectId || page.nextCursor !== null) return null
    const matches: string[] = []
    for (const { threadId, projectId: owner } of page.threads) {
      if (owner !== projectId) continue
      if ((await this.read(threadId, { limit: 1 }, 50)).thread.branch === branch) matches.push(threadId)
    }
    return matches.length === 1 ? matches[0]! : null
  }

  /** History lookup needs settled roots too. It never grants access by name or branch. */
  async listedThreadIds(projectId: string, mode: 'all-roots' | 'unsettled', strict = true) {
    const listed: string[] = []
    const roots = mode === 'all-roots'
    const max = roots ? 2000 : 200
    for (let cursor = 0; cursor < max;) {
      const page = await this.request('t3_thread_list', { projectId, cursor, limit: Math.min(50, max - cursor),
        ...(roots ? { includeSubagents: false } : { settled: false }) }, outputs.t3_thread_list)
      if (page.projectId !== projectId) throw new DevT3Error('invalid_response')
      for (const row of page.threads) if (row.projectId === projectId) listed.push(row.threadId)
      if (page.nextCursor === null) return listed
      if (!page.threads.length || page.nextCursor <= cursor) throw new DevT3Error('invalid_response')
      cursor = page.nextCursor
    }
    if (strict) throw new DevT3Error('invalid_response')
    return []
  }
  /** Never interpret a partial or ambiguous scan as permission to launch. */
  async branchThreads(projectId: string, branch: string, strict = true, observe?: (writers: string[]) => void) {
    const listed = await this.listedThreadIds(projectId, 'unsettled', strict)
    const matches: Awaited<ReturnType<DevT3Client['read']>>[] = []
    const worktrees = new Set<string>()
    const shared = new Set<string>()
    for (const threadId of listed) {
      const read = await this.read(threadId, { limit: 1 }, 50).catch(error => {
        if (error instanceof DevT3Refusal && error.code === 'thread_not_found') return null
        throw error
      })
      if (!read) continue
      const { thread: item } = read
      if (item.archived || item.settled || item.projectId !== projectId) continue
      if (!item.readOnly && item.worktreePath) {
        if (worktrees.has(item.worktreePath)) shared.add(item.worktreePath)
        worktrees.add(item.worktreePath)
      }
      if (item.branch === branch) matches.push(read)
    }
    observe?.(matches.flatMap(p => p.thread.readOnly ? [] : [p.thread.threadId]))
    if (strict && matches.some(p => shared.has(p.thread.worktreePath ?? ''))) throw new DevT3Error('invalid_response')
    return matches
  }
  async findBranch(projectId: string, branch: string, excludeThreadId?: string) {
    const rows = (await this.branchThreads(projectId, branch, false))
      .filter(p => !p.thread.readOnly && p.thread.threadId !== excludeThreadId)
    return rows.length === 1 ? rows[0]! : null
  }
  async interrupt(threadId: string, clientRequestId: string, timeout?: number) {
    const result = await this.request('t3_thread_interrupt', { threadId, clientRequestId }, outputs.t3_thread_interrupt, timeout)
    if (result.threadId !== threadId) throw new DevT3Error('invalid_response')
    return result
  }
}

export function t3RunObservation(run?: { executedModel?: string | null; executedEffort?: string | null }) {
  const observed = (value?: string | null) => value && safeDevT3Field(value) ? value : 'unknown'
  return { executedModel: observed(run?.executedModel), effort: observed(run?.executedEffort) }
}
