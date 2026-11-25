import { useEffect, useRef } from 'react'
import { NativeKelpieCapabilitySchema, NativeKelpieHostRequestSchema, NativeKelpieMessageSchema } from '@nessie/schemas/kelpie-host'
import { nativeKelpie } from '../../modules/nessie-kelpie'

const trusted = (url: string, origin: string): boolean => {
  try {
    const value = new URL(url)
    return !value.username && !value.password && value.origin === origin
  } catch { return false }
}

/** Only a nonce installed in the trusted top-level document can reach the native browser. */
export const useNativeKelpie = (adminUrl: string, runScript: (script: string) => void) => {
  const origin = new URL(adminUrl).origin
  const binding = useRef<string | null>(null)
  const generation = useRef(0)
  const scripts = useRef(runScript)
  scripts.current = runScript
  const publish = (nonce: string, script: string): void => {
    scripts.current('(() => { if (window.top !== window || location.origin !== '
      + JSON.stringify(origin) + ' || window.__nessieNativeKelpie?.nonce !== '
      + JSON.stringify(nonce) + ') return; ' + script + ' })();')
  }
  const retire = (): void => {
    generation.current += 1
    binding.current = null
    void nativeKelpie?.retire().catch(() => undefined)
  }
  useEffect(() => {
    const subscription = nativeKelpie?.addListener('onHostRequest', event => {
      let value: unknown
      try { value = JSON.parse(event.message) } catch { return }
      const parsed = NativeKelpieHostRequestSchema.safeParse(value)
      if (!parsed.success || parsed.data.nonce !== binding.current) return
      publish(parsed.data.nonce, 'window.dispatchEvent(new CustomEvent("nessie:kelpie-host-request", {detail:'
        + JSON.stringify(parsed.data) + '}));')
    })
    return () => { subscription?.remove(); retire() }
    // The document origin is fixed for this shell; callbacks read the current script dispatcher.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin])
  return {
    retire,
    loaded: async (url: string): Promise<void> => {
      if (!nativeKelpie || !trusted(url, origin)) return
      const attempt = generation.current
      const prepared = await nativeKelpie.prepare()
      const capability = NativeKelpieCapabilitySchema.safeParse(prepared && {
        protocolVersion: prepared.protocolVersion, nonce: prepared.nonce,
      })
      if (generation.current !== attempt || !capability.success) return
      binding.current = capability.data.nonce
      scripts.current('(() => { if (window.top !== window || location.origin !== ' + JSON.stringify(origin)
        + ') return; window.__nessieNativeKelpie = ' + JSON.stringify(capability.data)
        + '; window.__nessieNativeKelpieLocalBrowser = '
        + JSON.stringify(prepared?.localBrowser === true ? capability.data : null)
        + '; window.__nessieNativeKelpiePresentation = ' + JSON.stringify(capability.data)
        + '; window.dispatchEvent(new Event("nessie:native-shell-info")); })();')
    },
    receive: (value: unknown, sourceUrl: string): boolean => {
      if (!value || typeof value !== 'object' || !('type' in value)
        || value.type !== 'nessie:kelpie') return false
      const parsed = NativeKelpieMessageSchema.safeParse(value)
      if (!nativeKelpie || !trusted(sourceUrl, origin)
        || !parsed.success || parsed.data.nonce !== binding.current) return true
      const message = parsed.data
      const serialized = JSON.stringify(message)
      if (serialized.length > 24_576) return true
      const acknowledge = (ok: boolean): void => publish(message.nonce,
        'window.dispatchEvent(new CustomEvent("nessie:kelpie-result", {detail:'
        + JSON.stringify({ nonce: message.nonce, requestId: message.requestId, ok }) + '}));')
      void nativeKelpie.receive(serialized).then(() => acknowledge(true), () => acknowledge(false))
      return true
    },
  }
}
