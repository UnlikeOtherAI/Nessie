import { nativeConsentCallbackUrl } from '@nessie/schemas/team-interface'
import { isConnectorAuthorizationUrl } from './connector-authorization'
import { completeExternalAuth } from './external-auth-session'
import type { ExternalAuthTerminalResult } from './external-auth-delivery'

// The OS also publishes the Custom Tabs result as a deep link. Don't forward a native
// calendar or WhatsApp receipt to the document's independent authorization queue.
const nativeStates = new Set<string>()
export function belongsToPageConsent(url: string): boolean {
  try { return nativeStates.has(new URL(url).searchParams.get('state') ?? '') }
  catch { return false }
}

export async function runPageConsent(
  wire: string, app: 'family' | 'nessie', finish: (state: string, result: ExternalAuthTerminalResult) => void,
): Promise<void> {
  let request: { authorizeUrl?: unknown; state?: unknown }
  try { request = JSON.parse(wire) } catch { return }
  const state = request?.state
  if (typeof state !== 'string' || !/^[a-f0-9-]{36}$/i.test(state)) return
  const url = request.authorizeUrl
  if (nativeStates.size || typeof url !== 'string' || !isConnectorAuthorizationUrl(url)) {
    finish(state, { kind: 'error', callbackUrl: '' })
    return
  }
  nativeStates.add(state)
  try {
    finish(state, await completeExternalAuth(url, nativeConsentCallbackUrl(app), state, true))
  } finally { nativeStates.delete(state) }
}
