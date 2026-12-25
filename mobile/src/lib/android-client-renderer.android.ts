// Use the exact offline rendering functions shipped with SwiftUI. Hermes loads
// their catalogue on first use. No document, scripts or user markup are executed.
export type ClientRendererModule = {
  addListener(event: 'onClientRender', listener: (request: {
    id: string; action: string; args: string
  }) => void): { remove(): void }
  clientBlockId(): string
  clientRenderReply?(id: string, reply: string): void
}
const actions = new Set([
  'contact', 'signup', 'emailCanvas', 'catalogue', 'newNewsletterBlock', 'layoutDocument',
  'presetDocument', 'designList', 'designSearch', 'design', 'designerChange',
])

// JavaScriptCore and Hermes lack the browser clone/UUID APIs on some OS
// versions. The bundled functions run synchronously, on JSON values only.
function render(chat: ClientRendererModule, action: string, args: string) {
  const runtime = globalThis as unknown as {
    crypto?: { randomUUID?: () => string }; structuredClone?: (input: unknown) => unknown
  }
  const needClone = !runtime.structuredClone
  const needCrypto = !runtime.crypto
  const needUUID = !runtime.crypto?.randomUUID
  try {
    if (needClone) runtime.structuredClone = input => JSON.parse(JSON.stringify(input)) as unknown
    if (needCrypto) runtime.crypto = {}
    if (needUUID && runtime.crypto) runtime.crypto.randomUUID = () => chat.clientBlockId()
    const renderer = require('../../modules/nessie-chat/ios/ClientsRenderer.generated.js') as
      Record<string, (...values: unknown[]) => unknown>
    const values: unknown = JSON.parse(args)
    if (!Array.isArray(values)) return '{}'
    if (action === 'catalogue' && values.length === 1) {
      const catalogue = renderer.catalogue() as { settings: Record<string, unknown> }
      const fresh = Object.fromEntries(Object.keys(catalogue.settings).map(type =>
        [type, renderer.newNewsletterBlock(type, values[0])]))
      return JSON.stringify({ value: { ...catalogue, fresh } })
    }
    return JSON.stringify({ value: renderer[action](...values) })
  } finally {
    if (needClone) delete runtime.structuredClone
    if (needCrypto) delete runtime.crypto
    else if (needUUID && runtime.crypto) delete runtime.crypto.randomUUID
  }
}

export function installClientRenderer(chat: ClientRendererModule | null) {
  if (!chat?.clientRenderReply) return
  const subscription = chat.addListener('onClientRender', ({ id, action, args }) => {
    let reply = '{}'
    try {
      if (actions.has(action)) reply = render(chat, action, args)
    } catch {
      // The native caller shows a localized error. Never log form or message data.
    }
    chat.clientRenderReply?.(id, reply)
  })
  return () => subscription.remove()
}
