import { useCallback, useRef } from 'react'
import {
  NewsletterDesignerOperationSchema,
  applyNewsletterDesignerOperation,
  type NewsletterDesignerApplied,
  type NewsletterDesignerChatRequest,
  type NewsletterDesignerState,
  type NewsletterEmailDocument,
  type UiLanguage,
} from '@nessie/schemas'

import { useChatStream } from '../designer/chat-stream'

/**
 * The newsletter designer beside the canvas (docs/standards/newsletter.md →
 * "Agents"): the Agent Designer's chat transport, with the email on the
 * canvas as what its tool calls change.
 *
 * The server has already checked each change against the email this turn was
 * sent with, and streams it as an operation. It is made here on the email as
 * it is on the canvas now, with the same function the server used, so an edit
 * the person made meanwhile stays; a change the canvas can no longer take is
 * kept and said to the designer with the next message, for it to correct.
 */

export type NewsletterDesignerChatOptions = {
  /** The canvas's current email. */
  getDocument: () => NewsletterEmailDocument
  /** Puts an edited email on the canvas, undoable there. */
  applyDocument: (next: NewsletterEmailDocument) => void
  getMeta: () => { previewText: string; subject: string }
  applyMeta: (patch: { previewText?: string; subject?: string }) => void
  /** The team's pictures the designer may place. */
  pictures: ReadonlyArray<{ id: string; name: string }>
  /** The language the person reads the admin in: a design the designer uses is written in it unless they say otherwise. */
  language: UiLanguage
}

const CHAT_PATH = '/api/comms/newsletter/designer/chat'
const UNKNOWN_CHANGE = 'The canvas was sent a change it does not know.'

/** One streamed change made on a copy of the canvas's email, or why the canvas cannot take it. */
export const applyNewsletterDesignerChange = (
  state: NewsletterDesignerState,
  change: unknown,
): NewsletterDesignerApplied => {
  const operation = NewsletterDesignerOperationSchema.safeParse(change)
  if (!operation.success) return { ok: false, reason: UNKNOWN_CHANGE }
  return applyNewsletterDesignerOperation(state, operation.data)
}

export const useNewsletterDesignerChat = (options: NewsletterDesignerChatOptions) => {
  const { applyDocument, applyMeta, getDocument, getMeta, pictures } = options
  // Read when a message is sent, so a language changed meanwhile is the one that goes.
  const language = useRef(options.language)
  language.current = options.language
  /** What the canvas refused during the answer now streaming, said with the next message. */
  const refused = useRef<string[]>([])
  /** The last email handed to the canvas, and the one the canvas held then. */
  const handed = useRef<{ before: NewsletterEmailDocument; made: NewsletterEmailDocument } | null>(null)

  const applyChange = useCallback((name: string, change: unknown) => {
    const onCanvas = getDocument()
    // Several changes arrive in one breath. Until the canvas shows the last
    // one, the next builds on it rather than on the email it replaced.
    const document = handed.current?.before === onCanvas ? handed.current.made : onCanvas
    const state: NewsletterDesignerState = { document, ...getMeta() }
    const applied = applyNewsletterDesignerChange(state, change)
    if (!applied.ok) {
      refused.current.push(`${name}: ${applied.reason}`)
      return
    }
    if (applied.state.document !== state.document) {
      handed.current = { before: onCanvas, made: applied.state.document }
      applyDocument(applied.state.document)
    }
    const patch = {
      ...(applied.state.subject === state.subject ? {} : { subject: applied.state.subject }),
      ...(applied.state.previewText === state.previewText ? {} : { previewText: applied.state.previewText }),
    }
    if (Object.keys(patch).length > 0) applyMeta(patch)
  }, [applyDocument, applyMeta, getDocument, getMeta])

  const chat = useChatStream({
    initial: { input: '', messages: [] },
    request: (messages) => {
      // Said once: what the last answer could not change is this message's to carry.
      const notApplied = refused.current
      refused.current = []
      const body: NewsletterDesignerChatRequest = {
        messages, document: getDocument(), ...getMeta(), pictures: [...pictures], notApplied,
        language: language.current,
      }
      return { path: CHAT_PATH, body }
    },
    onToolEvent: (event, data) => {
      if (event === 'tool_call.done') applyChange(String(data.name ?? ''), data.args)
    },
    onStart: () => { handed.current = null },
  })

  const { send, setInput, state, stop } = chat
  const onSend = useCallback((message: string) => { void send(message, undefined) }, [send])
  return {
    error: state.error,
    input: state.input,
    messages: state.messages,
    onInputChange: setInput,
    onSend,
    onStop: stop,
    status: state.status,
    streaming: state.streaming,
    thinking: state.thinking,
  }
}
