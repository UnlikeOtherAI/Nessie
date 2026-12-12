import type { ProviderMessage } from '@nessie/runtime'
import type { ProviderMessage as LocalInferenceMessage } from '@nessie/schemas'

/** Serialize admitted image bytes before hashing, sealing and validating the host request. */
export const localInferenceMessages = (messages: readonly ProviderMessage[]): LocalInferenceMessage[] =>
  messages.map((message) => {
    if (message.role !== 'user') return message
    return { role: 'user', content: message.images?.length ? [
      ...(message.content ? [{ type: 'text' as const, text: message.content }] : []),
      ...message.images.map((image) => ({ type: 'image' as const,
        imageUrl: `data:${image.mime};base64,${image.dataBase64}` })),
    ] : message.content }
  })
