import type { ClientRendererModule } from './android-client-renderer.android'

/** iOS renders newsletters and forms natively in JavaScriptCore (`ClientsNewsletterRenderer.swift`). */
export function installClientRenderer(_chat: ClientRendererModule | null): (() => void) | undefined {
  return undefined
}
