import { useCallback, useEffect, useRef } from 'react'
import type { AgentDesignerActions, AgentFormState } from './types'
import type { AgentModelOption } from '../../lib/api-client'
import type { DesignerPageContext } from './types'
import { useChatStream, type ChatMessage, type SetDesignerChatState } from './chat-stream'

export type { ChatMessage, DesignerChatError, DesignerChatErrorCode } from './chat-stream'

export type DesignerChatDraft = {
  input: string
  messages: ChatMessage[]
}

/**
 * What one send may say beyond the message. `quickSetup` is Simple setup's
 * "Suggest a setup": the message is the person's description, and the service
 * tells the Design Assistant to fill the whole draft from it in one turn. It
 * is a mode the screen is in, never a reading of the message. The models it
 * may choose from then are the levels, cheapest first.
 */
export type DesignerSendOptions = {
  availableModels?: AgentModelOption[]
  quickSetup?: boolean
}

type DesignerChatOptions = {
  draft: {
    draft: DesignerChatDraft
    revision: number
    setDraft: (value: DesignerChatDraft) => void
  }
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
  availableModels: AgentModelOption[],
  options: DesignerChatOptions,
) => {
  const { draft: storedChat, revision: draftRevision, setDraft: setChatDraft } = options.draft
  const activeToolCallsRef = useRef(
    new Map<string, ActiveToolCall>(),
  )
  const settle = useCallback(() => {
    actions.dispatch({ type: 'clear_streaming', field: '' })
    activeToolCallsRef.current.clear()
  }, [actions])
  const chat = useChatStream<DesignerSendOptions>({
    initial: storedChat,
    request: (messages, sendOptions) => ({
      path: '/api/v1/agents/designer/chat',
      body: {
        messages,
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
        availableModels: sendOptions.availableModels ?? availableModels,
        pageContext: options.pageContext,
        ...(sendOptions.quickSetup ? { quickSetup: true } : {}),
      },
    }),
    onToolEvent: (event, data, setChatState) =>
      processToolEvent(event, data, setChatState, actions, activeToolCallsRef.current, options),
    onStart: () => activeToolCallsRef.current.clear(),
    onSettled: settle,
  })
  const { setState, state } = chat

  const restoredRevisionRef = useRef<number | null>(null)
  const pendingRestoreRef = useRef<DesignerChatDraft | null>(null)
  useEffect(() => {
    if (restoredRevisionRef.current === draftRevision) return
    restoredRevisionRef.current = draftRevision
    if (draftRevision === 0) return
    pendingRestoreRef.current = storedChat
    setState((current) => ({
      ...current,
      input: storedChat.input,
      messages: storedChat.messages,
    }))
  }, [draftRevision, setState, storedChat])

  const mirrorDirtyRef = useRef(false)
  useEffect(() => {
    const messages = state.messages.filter((message) => message.content.trim().length > 0)
    // The mount's empty state must not replace a draft before hydration lands.
    if (draftRevision === 0 && !mirrorDirtyRef.current && !state.input && messages.length === 0) return
    mirrorDirtyRef.current = true
    const pendingRestore = pendingRestoreRef.current
    if (pendingRestore) {
      const restored = pendingRestore.input === state.input
        && JSON.stringify(pendingRestore.messages) === JSON.stringify(messages)
      if (!restored) return
      pendingRestoreRef.current = null
    }
    setChatDraft({ input: state.input, messages })
  }, [draftRevision, setChatDraft, state.input, state.messages])

  const { send: sendChat, setInput, stop } = chat
  const send = useCallback(
    (userMessage: string, sendOptions: DesignerSendOptions = {}) => sendChat(userMessage, sendOptions),
    [sendChat],
  )

  return { ...state, send, setInput, stop }
}

/** A tool call of the Designer's answer, written into the form as it streams. */
const processToolEvent = (
  event: string,
  data: Record<string, unknown>,
  setState: SetDesignerChatState,
  actions: AgentDesignerActions,
  activeToolCalls: Map<string, ActiveToolCall>,
  options: DesignerChatOptions,
): void => {
  switch (event) {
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
  }
}
