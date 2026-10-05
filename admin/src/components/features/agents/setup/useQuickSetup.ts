import { useCallback, useEffect, useRef, useState } from 'react'

import type { DesignerChatError, DesignerSendOptions } from '../../../../facades/designer/hooks'
import type { AgentModelOption } from '../../../../lib/api-client'
import type { AgentConfigForm } from '../page/useAgentConfigForm'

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
 */
export const useQuickSetup = (chat: QuickSetupChat, form: AgentConfigForm) => {
  const [running, setRunning] = useState(false)
  // Whether the last send from this control is the one the chat's error is about.
  const [ownsError, setOwnsError] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [suggested, setSuggested] = useState<Pick<AgentModelOption, 'model' | 'provider'> | null>(null)
  const sawStreaming = useRef(false)
  // A run the person stopped suggested nothing: whatever level is selected
  // then is theirs or the default, and its words so far are not a summary.
  const stopped = useRef(false)

  const { error, messages, send, stop, streaming } = chat
  const { selectedModel } = form
  const description = form.state.systemPrompt
  const levels = form.capabilityChoices

  // The run ends when the stream does. The form is read here, in an effect,
  // because the send's own closure still holds the form from before it.
  useEffect(() => {
    if (!running) return
    if (streaming) {
      sawStreaming.current = true
      return
    }
    if (!sawStreaming.current) return
    sawStreaming.current = false
    setRunning(false)
    if (error || stopped.current) return
    const last = messages[messages.length - 1]
    setNote(last?.role === 'assistant' && last.content.trim() ? last.content.trim() : null)
    setSuggested(selectedModel ? { model: selectedModel.model, provider: selectedModel.provider } : null)
  }, [error, messages, running, selectedModel, streaming])

  const suggest = useCallback(() => {
    if (!description.trim() || streaming) return
    stopped.current = false
    setNote(null)
    setOwnsError(true)
    setRunning(true)
    void send(description, {
      quickSetup: true,
      // With levels set, the assistant chooses among them, cheapest first.
      ...(levels.length > 0 ? { availableModels: levels.map((level) => level.option) } : {}),
    })
  }, [description, levels, send, streaming])

  const stopRun = useCallback(() => {
    stopped.current = true
    stop()
  }, [stop])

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
