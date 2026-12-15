import { reportAdminFault } from '../../lib/error-reporting'
import { hasSseContentType, reportStreamFrameFault } from '../threads/stream-retry'
import { useCallback, useRef, useState } from 'react'
import type { AgentDesignerActions, AgentFormState } from './types'
import { getBaseUrl, type AgentModelOption } from '../../lib/api-client'
import { readSseStream } from '../../lib/sse'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import type { DesignerPageContext } from './types'
import i18n from '../../i18n/i18n'

export type ChatMessage = {
  content: string
  role: 'assistant' | 'user'
}

type DesignerChatState = {
  error: string | null
  messages: ChatMessage[]
  status: string | null
  streaming: boolean
  thinking: boolean
}

type DesignerChatOptions = {
  onToolCall?: (name: string, args: Record<string, unknown>) => boolean
  /** True means the active page handles or refuses this UI change itself. */
  onToolCallStart?: (name: string) => boolean
  pageContext?: DesignerPageContext
}

// Maps tool call names to the streaming field they affect
const TOOL_TO_FIELD: Record<string, string> = {
  set_name: 'name',
  set_role: 'role',
  set_system_prompt: 'systemPrompt',
}

type ActiveToolCall = {
  argsBuffer: string
  handledByActivePage: boolean
  lastContentLen: number
  name: string
}

/**
 * Extract the "content" value from a partially-streamed JSON args string
 * like `{"content":"Hello wor`. Returns null if the key hasn't appeared yet.
 */
const extractPartialContent = (buf: string): string | null => {
  const marker = buf.indexOf('"content"')
  if (marker === -1) return null

  // Find the colon after "content", then the opening quote
  const colonIdx = buf.indexOf(':', marker + 9)
  if (colonIdx === -1) return null
  const quoteIdx = buf.indexOf('"', colonIdx + 1)
  if (quoteIdx === -1) return null

  // Everything after the opening quote is partial content
  let raw = buf.slice(quoteIdx + 1)

  // Strip trailing "} if the JSON object closed
  if (raw.endsWith('"}')) raw = raw.slice(0, -2)
  else if (raw.endsWith('"')) raw = raw.slice(0, -1)

  // Unescape JSON string escapes
  try {
    return JSON.parse('"' + raw + '"') as string
  } catch {
    // Incomplete escape at tail — parse everything except last char
    if (raw.length > 0 && raw.endsWith('\\')) {
      try {
        return JSON.parse('"' + raw.slice(0, -1) + '"') as string
      } catch { /* fall through */ }
    }
    return raw
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\')
  }
}

const scrollSystemPromptToBottom = (): void => {
  const el = document.getElementById('agent-system-prompt')
  if (el) el.scrollTop = el.scrollHeight
}

/**
 * The sidebar's transport. It deliberately no longer sends a tool list: the
 * service reads this organisation's live catalogue itself (the same member-safe
 * projection `agent_tool_catalog` answers from), so the two faces of the Agent
 * Designer cannot enumerate different tools and the browser is not the source
 * of what the team has.
 */
export const useDesignerChat = (
  formState: AgentFormState,
  actions: AgentDesignerActions,
  availableModels: AgentModelOption[] = [],
  options: DesignerChatOptions = {},
) => {
  const { token } = useAuthSession()
  const [state, setState] = useState<DesignerChatState>({
    error: null,
    messages: [],
    status: null,
    streaming: false,
    thinking: false,
  })
  const abortRef = useRef<AbortController | null>(null)
  const activeToolCallsRef = useRef(
    new Map<string, ActiveToolCall>(),
  )

  const send = useCallback(
    async (userMessage: string) => {
      if (!userMessage.trim() || state.streaming) return

      const userMsg: ChatMessage = { role: 'user', content: userMessage.trim() }
      const allMessages = [...state.messages, userMsg]

      setState((prev) => ({
        ...prev,
        error: null,
        messages: [
          ...prev.messages,
          userMsg,
          { role: 'assistant', content: '' },
        ],
        status: null,
        streaming: true,
        thinking: true,
      }))

      activeToolCallsRef.current.clear()
      const controller = new AbortController()
      abortRef.current = controller

      let failureReported = false
      let statusCode: number | undefined
      try {
        const baseUrl = getBaseUrl()
        const response = await fetch(`${baseUrl}/api/designer/chat`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messages: allMessages.filter((m) => m.content.trim() !== ''),
            formState: {
              name: formState.name,
              role: formState.role,
              systemPrompt: formState.systemPrompt,
              provider: formState.provider,
              model: formState.model,
              tools: formState.tools,
            },
            // Sent in picker order, so the prompt's "leading model" and the
            // form's preselection are the same entry.
            availableModels,
            pageContext: options.pageContext,
          }),
          signal: controller.signal,
        })

        statusCode = response.status
        if (!response.ok) {
          void response.body?.cancel().catch(() => undefined)
          throw new Error('Designer stream rejected')
        }

        if (!hasSseContentType(response, 'designer')) {
          failureReported = true
          void response.body?.cancel().catch(() => undefined)
          throw new Error('Designer stream has an invalid content type')
        }
        if (!response.body) {
          throw new Error('No response body')
        }

        await readSseStream(response.body, (frame) => {
          if (frame.data === undefined && !frame.event) return
          try {
            processEvent(
              frame.event ?? '',
              JSON.parse(frame.data ?? '') as Record<string, unknown>,
              setState,
              actions,
              activeToolCallsRef.current,
              options,
            )
          } catch (error) {
            reportStreamFrameFault(error, 'designer')
          }
        })
      } catch (err) {
        if (controller.signal.aborted) return
        if (!failureReported && navigator.onLine !== false) {
          reportAdminFault(err, 'stream', { faultCode: 'designer_sse_outage', statusCode })
        }
        setState((prev) => ({
          ...prev,
          error: i18n.t('designer.chatFailed', { ns: 'agents' }),
          status: null,
          streaming: false,
          thinking: false,
        }))
      } finally {
        actions.dispatch({ type: 'clear_streaming', field: '' })
        activeToolCallsRef.current.clear()
        setState((prev) => ({
          ...prev,
          status: null,
          streaming: false,
          thinking: false,
        }))
        abortRef.current = null
      }
    },
    [
      state.messages,
      state.streaming,
      formState,
      actions,
      token,
      availableModels,
      options,
    ],
  )

  const stop = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    activeToolCallsRef.current.clear()
    setState((prev) => ({
      ...prev,
      status: null,
      streaming: false,
      thinking: false,
    }))
    actions.dispatch({ type: 'clear_streaming', field: '' })
  }, [actions])

  return { ...state, send, stop }
}

const processEvent = (
  event: string,
  data: Record<string, unknown>,
  setState: React.Dispatch<React.SetStateAction<DesignerChatState>>,
  actions: AgentDesignerActions,
  activeToolCalls: Map<string, ActiveToolCall>,
  options: DesignerChatOptions,
): void => {
  switch (event) {
    case 'reasoning.delta': {
      // Model is thinking — keep thinking state on (already set at stream start)
      setState((prev) => (prev.thinking ? prev : { ...prev, thinking: true }))
      break
    }

    case 'text.delta': {
      const content = String(data.content ?? '')
      setState((prev) => {
        const msgs = [...prev.messages]
        const last = msgs[msgs.length - 1]
        if (last?.role === 'assistant') {
          msgs[msgs.length - 1] = {
            ...last,
            content: last.content + content,
          }
        }
        return { ...prev, messages: msgs, status: null, thinking: false }
      })
      break
    }

    case 'status': {
      const message = String(data.message ?? '')
      setState((prev) => ({
        ...prev,
        status: message,
        thinking: true,
      }))
      break
    }

    case 'tool_call.start': {
      const name = String(data.name ?? '')
      const id = String(data.id ?? '')
      const activePageHandlesCall = options.onToolCallStart?.(name) ?? false
      const field = TOOL_TO_FIELD[name]
      if (field && !activePageHandlesCall) {
        actions.dispatch({ type: 'set_streaming', field })
      }
      // For set_system_prompt, clear the field so tokens stream in fresh
      if (name === 'set_system_prompt' && !activePageHandlesCall) {
        actions.dispatch({ type: 'set_system_prompt', prompt: '' })
      }
      activeToolCalls.set(id, {
        argsBuffer: '',
        handledByActivePage: activePageHandlesCall,
        lastContentLen: 0,
        name,
      })
      // Show status for known tool actions
      const statusMap: Record<string, string> = {
        set_system_prompt: 'Writing system prompt...',
        web_search: 'Searching the web...',
      }
      const status = statusMap[name] ?? null
      setState((prev) => ({
        ...prev,
        thinking: false,
        status: status ?? prev.status,
      }))
      break
    }

    case 'tool_call.delta': {
      const id = String(data.id ?? '')
      const argChunk = String(data.args ?? '')
      const tc = activeToolCalls.get(id)
      if (!tc) break

      tc.argsBuffer += argChunk

      // Stream content tokens into system prompt textarea
      if (tc.name === 'set_system_prompt' && !tc.handledByActivePage) {
        const fullContent = extractPartialContent(tc.argsBuffer)
        if (fullContent !== null && fullContent.length > tc.lastContentLen) {
          const newChunk = fullContent.slice(tc.lastContentLen)
          tc.lastContentLen = fullContent.length
          actions.dispatch({ type: 'append_system_prompt', chunk: newChunk })
          scrollSystemPromptToBottom()
        }
      }
      break
    }

    case 'tool_call.done': {
      const name = String(data.name ?? '')
      const id = String(data.id ?? '')
      const args = data.args as Record<string, unknown> | undefined
      if (args) {
        const handled = options.onToolCall?.(name, args) ?? false
        // For system prompt, skip the full set — we already streamed it in
        if (handled) {
          // The active page owns this control. It reveals and changes the
          // exact UI surface rather than letting a hidden editor drift away.
        } else if (name !== 'set_system_prompt') {
          actions.applyToolCall(name, args)
        } else {
          // Final safety set in case streaming missed chars
          const content = String(args.content ?? '')
          actions.dispatch({ type: 'set_system_prompt', prompt: content })
        }
      }
      const field = TOOL_TO_FIELD[name]
      if (field) {
        actions.dispatch({ type: 'clear_streaming', field })
      }
      activeToolCalls.delete(id)
      break
    }

    case 'error': {
      setState((prev) => ({
        ...prev,
        error: i18n.t('designer.chatFailed', { ns: 'agents' }),
        status: null,
        thinking: false,
      }))
      break
    }
  }
}
