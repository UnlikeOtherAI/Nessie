import type { ModelProviderConfig } from '../types.js'

/**
 * Keep existing later application instructions in place on Vercel's
 * Anthropic chat route instead of letting the gateway hoist them and turn
 * the preceding answer into a prefill.
 * This changes only the wire representation, never the source conversation.
 */
export const applyVercelAnthropicContinuation = (
  config: Pick<ModelProviderConfig, 'provider' | 'serviceId'>,
  body: Record<string, unknown>,
): Record<string, unknown> => {
  if (config.provider !== 'openai-compatible' || config.serviceId?.trim().toLowerCase() !== 'vercel'
    || typeof body.model !== 'string' || !body.model.startsWith('anthropic/')
    || !Array.isArray(body.messages)) return body

  let conversationStarted = false
  const messages = body.messages.map((message: unknown) => {
    if (!message || typeof message !== 'object' || !('role' in message) || message.role !== 'system') {
      conversationStarted = true
      return message
    }
    if (!conversationStarted) return message
    const source = message as Record<string, unknown>
    return {
      ...source,
      role: 'user',
      // The role is an Anthropic protocol container, not human authorship.
      // Only an instruction that already exists in the input gets a block.
      content: '<nessie_application_instruction source_role="system">\n'
        + (typeof source.content === 'string' ? source.content : JSON.stringify(source.content))
        + '\n</nessie_application_instruction>',
    }
  })
  return { ...body, messages }
}
