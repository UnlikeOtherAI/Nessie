import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { getBaseUrl } from '../../lib/api-client'
import { readSseStream } from '../../lib/sse'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import { useAuthSession } from '../../providers/AuthSessionProvider'

/**
 * A designer's chat as the browser holds it: the conversation, one streamed
 * answer at a time, and the tool calls that answer makes. The Agent Designer's
 * sidebar (`hooks.ts`) and the newsletter designer
 * (`comms-newsletter/designer.ts`) are this one transport; each says where it
 * posts, what it sends, and what a tool call does to the thing open beside it.
 */

export type ChatMessage = {
  content: string
  role: 'assistant' | 'user'
}

export type DesignerChatErrorCode = 'BUDGET_EXCEEDED' | 'CREDITS_EXHAUSTED' | 'UNAVAILABLE'

export type DesignerChatError = { code: DesignerChatErrorCode }

export type DesignerChatState = {
  error: DesignerChatError | null
  input: string
  messages: ChatMessage[]
  status: string | null
  streaming: boolean
  thinking: boolean
}

export type SetDesignerChatState = Dispatch<SetStateAction<DesignerChatState>>

const errorCodeOf = (code: unknown): DesignerChatErrorCode =>
  code === 'CREDITS_EXHAUSTED' ? 'CREDITS_EXHAUSTED' : code === 'BUDGET_EXCEEDED' ? 'BUDGET_EXCEEDED' : 'UNAVAILABLE'

/**
 * The events every designer's stream shares: its thinking, its words, a status
 * line and an error. Answers whether the event was one of them; a tool call is
 * the designer's own to handle.
 */
export const applyChatStreamEvent = (
  event: string,
  data: Record<string, unknown>,
  setState: SetDesignerChatState,
): boolean => {
  switch (event) {
    case 'reasoning.delta': {
      // Model is thinking — keep thinking state on (already set at stream start)
      setState((prev) => (prev.thinking ? prev : { ...prev, thinking: true }))
      return true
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
      return true
    }

    case 'status': {
      const message = String(data.message ?? '')
      setState((prev) => ({
        ...prev,
        status: message,
        thinking: true,
      }))
      return true
    }

    case 'error': {
      setState((prev) => ({
        ...prev,
        error: { code: errorCodeOf(data.code) },
        status: null,
        thinking: false,
      }))
      return true
    }

    default:
      return false
  }
}

export type ChatStreamOptions<Send> = {
  /** The conversation and the unsent words the chat opens with. */
  initial: { input: string; messages: ChatMessage[] }
  /** Where one send posts and what it carries: the conversation so far, and whatever this send adds. */
  request: (messages: ChatMessage[], send: Send) => { body: unknown; path: string }
  /** A `tool_call.start`, `.delta` or `.done` of the answer being streamed. */
  onToolEvent: (event: string, data: Record<string, unknown>, setState: SetDesignerChatState) => void
  /** A send is starting: whatever a designer holds for one answer starts empty. */
  onStart?: () => void
  /** A send has ended, however it ended, or was stopped. */
  onSettled?: () => void
}

/**
 * The transport: one streamed answer at a time, stopped when the person stops
 * it, the component goes or the team they are looking at changes.
 */
export const useChatStream = <Send = undefined>(options: ChatStreamOptions<Send>) => {
  const { token } = useAuthSession()
  const context = useRef(readTeamContentContext()).current
  const abortRef = useRef<AbortController | null>(null)
  useEffect(() => () => abortRef.current?.abort(), [])
  const [state, setState] = useState<DesignerChatState>({
    error: null,
    input: options.initial.input,
    messages: options.initial.messages,
    status: null,
    streaming: false,
    thinking: false,
  })

  const send = useCallback(
    async (userMessage: string, extra: Send) => {
      if (!isCurrentTeamContent(context) || !userMessage.trim() || state.streaming) return

      const userMsg: ChatMessage = { role: 'user', content: userMessage.trim() }
      const allMessages = [...state.messages, userMsg]

      setState((prev) => ({
        ...prev,
        error: null,
        input: '',
        messages: [
          ...prev.messages,
          userMsg,
          { role: 'assistant', content: '' },
        ],
        status: null,
        streaming: true,
        thinking: true,
      }))

      options.onStart?.()
      const controller = new AbortController()
      abortRef.current = controller
      const abort = () => controller.abort()
      context.signal.addEventListener('abort', abort, { once: true })

      try {
        const { body, path } = options.request(allMessages.filter((m) => m.content.trim() !== ''), extra)
        const response = await fetch(`${getBaseUrl()}${path}`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        })

        if (!response.ok) {
          let code: DesignerChatErrorCode = 'UNAVAILABLE'
          try {
            const payload = await response.json() as { error?: { code?: unknown } }
            code = errorCodeOf(payload.error?.code)
          } catch { /* An unreadable error response is an unavailable designer. */ }
          setState((prev) => ({ ...prev, error: { code }, status: null, thinking: false }))
          return
        }

        if (!response.body) {
          throw new Error('No response body')
        }

        await readSseStream(response.body, (frame) => {
          if (!isCurrentTeamContent(context) || !frame.data) return
          try {
            const event = frame.event ?? ''
            const data = JSON.parse(frame.data) as Record<string, unknown>
            if (!applyChatStreamEvent(event, data, setState)) options.onToolEvent(event, data, setState)
          } catch {
            // A malformed frame must not break the stream: the assistant
            // bubble keeps growing from the frames that do parse.
          }
        })
      } catch (err) {
        if (!isCurrentTeamContent(context) || (err as Error).name === 'AbortError') return
        setState((prev) => ({
          ...prev,
          error: { code: 'UNAVAILABLE' },
          status: null,
          streaming: false,
          thinking: false,
        }))
      } finally {
        context.signal.removeEventListener('abort', abort)
        if (isCurrentTeamContent(context)) {
          options.onSettled?.()
          setState((prev) => ({
            ...prev,
            status: null,
            streaming: false,
            thinking: false,
          }))
          abortRef.current = null
        }
      }
    },
    [context, state.messages, state.streaming, token, options],
  )

  const stop = useCallback(() => {
    if (!isCurrentTeamContent(context)) return
    abortRef.current?.abort()
    abortRef.current = null
    setState((prev) => ({
      ...prev,
      status: null,
      streaming: false,
      thinking: false,
    }))
    options.onSettled?.()
  }, [context, options])

  const setInput = useCallback((input: string) => {
    if (!isCurrentTeamContent(context)) return
    setState((current) => ({ ...current, input }))
  }, [context])

  return { send, setInput, setState, state, stop }
}
