import { z } from 'zod'
import type { McpToolResult } from '@nessie/mcp-client'
import { isRejectedMcpCredential } from './mcp-credential-health.js'

const id = z.string().min(1).max(200)
const position = z.number().int().nonnegative().safe()
const runStatus = z.enum(['preparing', 'queued', 'starting', 'running', 'waiting',
  'completed', 'interrupted', 'failed', 'cancelled', 'rolled_back'])
const threadStatus = z.union([runStatus, z.literal('idle')])
const project = z.object({ id, title: z.string().max(200) })
const optionValue = z.union([z.string().min(1).max(64), z.boolean()])
const modelOption = z.object({
  id, values: z.array(optionValue).max(10), default: optionValue.optional(),
})
const uniqueIds = (items: { id: string }[]) => new Set(items.map(item => item.id)).size === items.length
const provider = z.object({
  providerInstanceId: id, driverKind: z.string().min(1).max(64), canRunChildTask: z.boolean(),
  constraints: z.array(z.string().max(1000)).max(10), omittedModels: position.optional(),
  models: z.array(z.object({ id, favorite: z.literal(true).optional(),
    options: z.array(modelOption).max(16).refine(uniqueIds).optional() })).max(8).refine(uniqueIds),
})
const effortOptions = z.object({ effort: optionValue.optional(), reasoningEffort: optionValue.optional(),
  thought_level: optionValue.optional() })
const thread = z.object({
  threadId: id, projectId: id, title: z.string(), status: threadStatus,
  archived: z.boolean(), settled: z.boolean(), pendingRequestCount: position,
  providerInstanceId: id, model: z.string(), updatedAt: z.string().datetime(), link: z.string().optional(),
})
const timeline = z.object({
  itemId: id, sourceThreadId: id, position, visibility: z.enum(['local', 'inherited', 'synthetic']),
  type: z.string(), status: z.enum(['idle', 'pending', 'running', 'waiting', 'completed', 'failed',
    'cancelled', 'interrupted']), title: z.string().nullable(), text: z.string().max(20_000).nullable(),
  textTruncated: z.boolean(), updatedAt: z.string().datetime(),
})
const outputs = {
  t3_project_list: z.object({ projects: z.array(project).max(200), nextCursor: position.nullable() }),
  t3_project_read: z.object({ id, defaultModelSelection: z.object({
    instanceId: id, model: id, options: effortOptions.optional(),
  }).nullable() }),
  orchestrator_capabilities: z.object({ providers: z.array(provider).max(16)
    .refine(items => new Set(items.map(item => item.providerInstanceId)).size === items.length) }),
  t3_environment_read: z.object({ environmentId: id, label: z.string(), serverVersion: z.string() }),
  t3_thread_launch: z.object({ threadId: id, projectId: id, link: z.string().optional(),
    modelSelection: z.object({ instanceId: id, model: z.string() }), runId: id.nullable(),
      status: runStatus.nullable() }),
  t3_thread_send: z.object({ threadId: id, runId: id, messageId: id, status: runStatus,
    delivery: z.enum(['started', 'queued', 'steered', 'restarted']) }),
  t3_thread_read: z.object({ thread, items: z.array(timeline).max(100),
    earlierPosition: position.nullable(), nextPosition: position.nullable(), hasMore: z.boolean() }),
  t3_thread_wait: z.object({ threadId: id, runId: id.nullable(), status: threadStatus, timedOut: z.boolean() }),
  t3_thread_interrupt: z.object({ threadId: id, runId: id.nullable(),
    status: z.enum(['no_active_run', 'interrupt_requested', 'completed', 'failed', 'cancelled',
      'interrupted', 'rolled_back']) }),
}

export class DevT3Error extends Error {
  constructor(readonly state: 'signed_out' | 'unreachable' | 'invalid_response') {
    super(`T3 Code: ${state}`)
  }
}

type Call = (tool: keyof typeof outputs, args: Record<string, unknown>) => Promise<McpToolResult>

/** Only typed operations can reach the transport. Never serialize an upstream error body. */
export class DevT3Client {
  constructor(private readonly call: Call, private readonly onRejected: () => Promise<void>) {}

  private async request<S extends z.ZodTypeAny>(name: keyof typeof outputs, args: Record<string, unknown>, schema: S)
    : Promise<z.output<S>> {
    let result: McpToolResult
    try {
      result = await this.call(name, args)
    } catch (error) {
      if (isRejectedMcpCredential(error)) {
        await this.onRejected()
        throw new DevT3Error('signed_out')
      }
      throw new DevT3Error('unreachable')
    }
    if (result.isError || result.resultType === 'input_required') throw new DevT3Error('unreachable')
    const parsed = schema.safeParse(result.structuredContent)
    if (!parsed.success) throw new DevT3Error('invalid_response')
    return parsed.data
  }

  environment() { return this.request('t3_environment_read', {}, outputs.t3_environment_read) }

  capabilities() { return this.request('orchestrator_capabilities', {}, outputs.orchestrator_capabilities) }

  async projectRead(projectId: string) {
    const result = await this.request('t3_project_read', { projectId }, outputs.t3_project_read)
    if (result.id !== projectId) throw new DevT3Error('invalid_response')
    return result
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

  async launch(args: { projectId: string; clientRequestId: string; title: string; message: string }) {
    const result = await this.request('t3_thread_launch', args, outputs.t3_thread_launch)
    if (result.projectId !== args.projectId) throw new DevT3Error('invalid_response')
    return result
  }

  async read(threadId: string, args: { limit: number; beforePosition?: number; afterPosition?: number },
    maxCharsPerItem = 20_000) {
    const page = await this.request('t3_thread_read', {
      threadId, view: 'activity', maxCharsPerItem, runLimit: 1, ...args,
    }, outputs.t3_thread_read)
    if (page.thread.threadId !== threadId) throw new DevT3Error('invalid_response')
    // A fork can include the timeline of another, unlinked thread.
    return { ...page, items: page.items.filter(item => item.sourceThreadId === threadId
      && item.visibility === 'local') }
  }

  async send(threadId: string, message: string, clientRequestId: string) {
    const result = await this.request('t3_thread_send', { threadId, message, clientRequestId }, outputs.t3_thread_send)
    if (result.threadId !== threadId) throw new DevT3Error('invalid_response')
    return result
  }

  async wait(threadId: string, timeoutMs: number) {
    const result = await this.request('t3_thread_wait', { threadId, timeoutMs: Math.min(30_000, Math.max(1,
      timeoutMs)) },
      outputs.t3_thread_wait)
    if (result.threadId !== threadId) throw new DevT3Error('invalid_response')
    return result
  }

  async interrupt(threadId: string, clientRequestId: string) {
    const result = await this.request('t3_thread_interrupt', { threadId, clientRequestId }, outputs.t3_thread_interrupt)
    if (result.threadId !== threadId) throw new DevT3Error('invalid_response')
    return result
  }
}
