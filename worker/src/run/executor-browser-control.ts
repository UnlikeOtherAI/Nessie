import {
  BROWSER_CONTROL_DESCRIPTION,
  BrowserControlError,
  browserControlInputSchema,
  createBrowserBackend,
  createBrowserControlProxy,
  type BrowserControlRequest,
} from '@unlikeotherai/kelpie-shared/browser-control'
import { ExecutorBrowserOpenArgumentsSchema } from '@nessie/schemas'
import { z } from 'zod'

import { commonBrowserAction, commonBrowserRequest, ObservedBrowserReferences } from './browser-control-actions.js'
import { ExecutorUnknownOutcomeError } from './executor-command-timing.js'
import { executorToolName } from './executor-tool-descriptors.js'
import { isFatalToolExecutionError } from './tool-execution-errors.js'
import { summarizeToolInput } from './tool-util.js'
import type { ExecutorToolset } from './executor-toolset.js'

export const EXECUTOR_BROWSER_CONTROL_TOOL_NAME = 'executor_browser_control'
const Observation = z.object({
  snapshotVersion: z.literal(1).optional(),
  accessibilityTree: z.array(z.object({ nodeId: z.number().int(), role: z.string(), name: z.string(),
    snapshotExcluded: z.boolean().optional(), snapshotName: z.string().optional() })).max(200),
  targets: z.array(z.object({ url: z.string(), title: z.string() })).max(12),
})

/** One shared request maps to at most one signed command and one provider id. */
export const createExecutorBrowserControl = (input: {
  sessionId: string
  allowedNames: ReadonlySet<string>
  dispatch: ExecutorToolset['dispatch']
}) => {
  const refs = new ObservedBrowserReferences()
  const tabId = `session_${input.sessionId}`
  const allowed = (key: string) => input.allowedNames.has(executorToolName(key))
  const methods = [
    'capabilities', 'documentation',
    ...(allowed('browser.open') ? ['tabs.new'] : []),
    ...(allowed('browser.observe') ? ['tabs.list', 'tab.snapshot', 'tab.screenshot'] : []),
    ...(allowed('browser.act') ? ['tab.goto', 'tab.click', 'tab.type', 'page.press', 'page.scroll'] : []),
  ] as BrowserControlRequest['method'][]
  let tail: Promise<unknown> = Promise.resolve()
  const descriptor = {
    toolName: EXECUTOR_BROWSER_CONTROL_TOOL_NAME,
    description: BROWSER_CONTROL_DESCRIPTION + ' This isolated executor exposes one implicit page, '
      + 'identified by its session handle. tabs.new requires an approved HTTPS URL and opens it once '
      + 'per run. Multi-tab selection, locators, scripts and horizontal scrolling are unavailable. '
      + 'Value-free tab.snapshot requires a rebuilt guest bundle with snapshotVersion 1; older guests return GUEST_UPGRADE_REQUIRED. '
      + 'Call executor_sandbox_stop to close the session.',
    inputSchema: browserControlInputSchema({ methods, compact: true }),
  }
  const execute = async (
    args: Record<string, unknown>,
    callId: string,
    options?: { signal?: AbortSignal; expiresBy?: Date },
  ) => {
    options?.signal?.throwIfAborted()
    const request = commonBrowserRequest(args)
    if (!request || Object.keys(args).some((key) => key !== 'request')) {
      return { toolCallRecordId: undefined, correctable: true as const,
        inputSummary: summarizeToolInput(args), success: false,
        output: 'executor_browser_control needs {request:{version:1,method,tabId?,params:{...}}}.' }
    }
    let nativeResult: Awaited<ReturnType<ExecutorToolset['dispatch']>> | undefined
    const command = async (key: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> => {
      nativeResult = await input.dispatch(executorToolName(key), payload, callId, options)
      let document: Record<string, unknown>
      try { document = JSON.parse(nativeResult.output) as Record<string, unknown> } catch {
        if (nativeResult.success) throw new ExecutorUnknownOutcomeError(nativeResult.toolCallRecordId)
        throw new BrowserControlError('COMMAND_REFUSED', 'The executor refused this browser command.')
      }
      if (document.code === 'EXECUTOR_COMMAND_UNKNOWN_OUTCOME' || document.code === 'EXECUTOR_RESULT_REFUSED') {
        throw new ExecutorUnknownOutcomeError(nativeResult.toolCallRecordId)
      }
      if (!nativeResult.success) throw new BrowserControlError('COMMAND_REFUSED', 'The executor refused this browser command.')
      return document
    }
    const drive = async (current: BrowserControlRequest): Promise<unknown> => {
      if (current.method === 'tabs.new') {
        const url = ExecutorBrowserOpenArgumentsSchema.safeParse(current.params)
        if (!url.success) throw new BrowserControlError('INVALID_ARGUMENTS', 'tabs.new requires an approved HTTPS URL on this executor.')
        refs.invalidate(tabId)
        await command('browser.open', url.data)
        return { id: tabId, url: url.data.url, title: '' }
      }
      if (current.method !== 'tabs.list' && current.tabId !== tabId) {
        throw new BrowserControlError('TAB_NOT_FOUND', 'This tab is not in the admitted executor browser. Call tabs.list.')
      }
      if (current.method === 'tab.screenshot') {
        if (current.params.fullPage === true || current.params.format !== undefined
          || current.params.quality !== undefined) {
          throw new BrowserControlError('UNSUPPORTED', 'This executor captures viewport WebP screenshots only; omit options.')
        }
        const result = await command('browser.observe', { includeScreenshot: true })
        const shot = z.object({ mime: z.literal('image/webp'), dataBase64: z.string().max(11_000) })
          .safeParse(result.screenshot)
        if (!shot.success) throw new BrowserControlError('INVALID_RESULT', 'The executor returned no screenshot.')
        return { type: 'image', mimeType: shot.data.mime, data: shot.data.dataBase64 }
      }
      if (current.method === 'tabs.list' || current.method === 'tab.snapshot') {
        const parsed = Observation.safeParse(await command('browser.observe', { includeScreenshot: false }))
        if (!parsed.success) throw new BrowserControlError('INVALID_RESULT', 'The executor returned no valid browser observation.')
        const page = parsed.data.targets[0]
        if (!page) throw new BrowserControlError('TAB_NOT_FOUND', 'The executor browser has no page.')
        if (current.method === 'tabs.list') return [{ id: tabId, url: page.url, title: page.title }]
        return refs.snapshot(tabId, { ...page, snapshotVersion: parsed.data.snapshotVersion,
          nodes: parsed.data.accessibilityTree, truncated: false }, current.params)
      }
      const nodeId = current.method === 'tab.click' || current.method === 'tab.type'
        ? refs.nodeId(tabId, current.params.ref) : undefined
      const action = commonBrowserAction(current, nodeId)
      if (!action) throw new BrowserControlError('UNSUPPORTED', 'This executor browser does not support this operation.')
      refs.invalidate(tabId)
      const result = await command('browser.act', action)
      return { status: result.status }
    }
    const operations = Object.fromEntries(methods.filter((method) =>
      method !== 'documentation' && method !== 'capabilities').map((method) => [method, drive]))
    const response = await createBrowserControlProxy(createBrowserBackend(operations, ['nessie-executor-session']), {
      isFatalError: isFatalToolExecutionError,
    }).call(request)
    if (!response.ok && response.error.mayHaveCompleted) {
      throw new ExecutorUnknownOutcomeError(nativeResult?.toolCallRecordId)
    }
    return { inputSummary: summarizeToolInput(args), success: response.ok,
      output: JSON.stringify(response), toolCallRecordId: nativeResult?.toolCallRecordId }
  }
  return {
    descriptor,
    execute: (...args: Parameters<typeof execute>): ReturnType<typeof execute> => {
      const next = tail.then(() => execute(...args))
      tail = next.catch(() => undefined)
      return next
    },
  }
}
