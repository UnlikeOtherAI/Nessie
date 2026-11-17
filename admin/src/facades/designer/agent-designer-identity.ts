import { useMutation } from '../../providers/useContentMutation'
import { AGENT_DESIGNER_SLUG, type AgentIdentityRecord } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useAgentIdentities } from '../agents/identity-directory'
import type { AgentFormState } from './types'
import type { ChatMessage } from './hooks'

/**
 * The sidebar is the Agent Designer, not a generic "Design Assistant".
 *
 * One brain, two doorways (D9): the panel on this page and the private DM are
 * the same specialist, so the panel wears its name and its picture from the
 * identity directory rather than a hard-coded label and a speech-bubble glyph.
 * The row is found by `systemSlug` — a structural fact the server writes —
 * never by matching a display name.
 */
export const useAgentDesignerAgent = (): AgentIdentityRecord | null => {
  // The shared slim directory includes the entitled read-only system tier.
  const { data: agents = [] } = useAgentIdentities()
  return agents.find((agent) => agent.systemSlug === AGENT_DESIGNER_SLUG) ?? null
}

export type ContinueInChatResult = {
  agentId: string
  channelId: string
  started: boolean
  threadId: string
}

/**
 * "Continue in chat": hand the request, conversation and open draft to the
 * person's own Agent Designer conversation. The server writes one hidden
 * briefing, never a message impersonating the person.
 */
export const useContinueDesignInChat = () => {
  const apiClient = useApiClient()

  return useMutation({
    mutationFn: (input: {
      editingAgentId?: string
      formState: AgentFormState
      messages: ChatMessage[]
    }) =>
      apiClient.post<ContinueInChatResult>('/api/designer/continue-in-chat', {
        ...(input.editingAgentId ? { editingAgentId: input.editingAgentId } : {}),
        messages: input.messages,
        formState: {
          model: input.formState.model,
          name: input.formState.name,
          provider: input.formState.provider,
          role: input.formState.role,
          systemPrompt: input.formState.systemPrompt,
          tools: input.formState.tools,
        },
      }),
  })
}
