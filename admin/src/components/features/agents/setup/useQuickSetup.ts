import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

import type { DesignerChatError, DesignerSendOptions } from '../../../../facades/designer/hooks'
import type { AgentModelOption } from '../../../../lib/api-client'
import type { AgentConfigForm } from '../page/useAgentConfigForm'
import { suggestedModelPair, type DesignerToolCallSeen } from './capability-options'

export type { DesignerToolCallSeen } from './capability-options'

type QuickSetupChat = {
  error: DesignerChatError | null
  messages: readonly { content: string; role: 'assistant' | 'user' }[]
  send: (message: string, options?: DesignerSendOptions) => Promise<void>
  stop: () => void
  streaming: boolean
}

/**
 * Simple setup's "Suggest a setup": the person's description goes to the
 * Design Assistant, which fills the same form through its own tools — name,
 * role, instructions, a level, the web on or off
 * (docs/plans/2026-10-05-agent-setup-modes.md, decision 7).
 *
 * It is the page's one conversation, so the exchange is also there on the
 * Assistant tab. What this adds is what Simple shows of it: that a run is
 * going, the level it settled on, and its closing words.
 *
 * `toolCalls` is the page's record of what the Design Assistant has called,
 * cleared here when a run starts: the level marked Suggested is the one the
 * assistant's own `set_model` named, never whichever happens to be selected.
 * The description is the person's own words in the field the assistant
 * rewrites — read-only while it does — so a run that is stopped or refused
 * puts them back. An error is this control's only when its own run ended in
 * it: the page has one conversation, and a later failure on the Assistant
 * tab is not a refused suggestion.
 */
export const useQuickSetup = (
  chat: QuickSetupChat,
  form: AgentConfigForm,
  toolCalls: RefObject<DesignerToolCallSeen[]>,
) => {
  const [running, setRunning] = useState(false)
  // Whether the last send from this control is the one the chat's error is about.
  const [ownsError, setOwnsError] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [suggested, setSuggested] = useState<Pick<AgentModelOption, 'model' | 'provider'> | null>(null)
  const sawStreaming = useRef(false)
  // A run the person stopped suggested nothing: whatever level is selected
  // then is theirs or the default, and its words so far are not a summary.
  const stopped = useRef(false)
  const described = useRef('')

  const { error, messages, send, stop, streaming } = chat
  const { modelOptions } = form
  const { setSystemPrompt } = form.actions
  const description = form.state.systemPrompt
  const levels = form.capabilityChoices

  // The run ends when the stream does. The form is read here, in an effect,
  // because the send's own closure still holds the form from before it.
  useEffect(() => {
    if (!running) {
      // A send that did not start here: whatever it ends in is not ours.
      if (streaming) setOwnsError(false)
      return
    }
    if (streaming) {
      sawStreaming.current = true
      return
    }
    if (!sawStreaming.current) return
    sawStreaming.current = false
    setRunning(false)
    if (stopped.current) return
    if (error) {
      // The assistant clears the field before it writes; a refusal must not
      // cost the person what they typed.
      setSystemPrompt(described.current)
      return
    }
    setOwnsError(false)
    const last = messages[messages.length - 1]
    setNote(last?.role === 'assistant' && last.content.trim() ? last.content.trim() : null)
    setSuggested(suggestedModelPair(toolCalls.current, modelOptions))
  }, [error, messages, modelOptions, running, setSystemPrompt, streaming, toolCalls])

  const suggest = useCallback(() => {
    if (!description.trim() || streaming) return
    stopped.current = false
    described.current = description
    toolCalls.current = []
    setNote(null)
    setOwnsError(true)
    setRunning(true)
    void send(description, {
      quickSetup: true,
      // With levels set, the assistant chooses among them, cheapest first.
      ...(levels.length > 0 ? { availableModels: levels.map((level) => level.option) } : {}),
    })
  }, [description, levels, send, streaming, toolCalls])

  const stopRun = useCallback(() => {
    stopped.current = true
    stop()
    setSystemPrompt(described.current)
  }, [setSystemPrompt, stop])

  return {
    canSuggest: Boolean(description.trim()) && !streaming,
    error: ownsError ? error : null,
    note,
    running: running && streaming,
    stop: stopRun,
    suggest,
    suggested,
  }
}

export type QuickSetup = ReturnType<typeof useQuickSetup>
