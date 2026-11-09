import { requireOptionalNativeModule } from 'expo-modules-core'

type CacheModule = { bootstrap: () => string }
const native = requireOptionalNativeModule<CacheModule>('NessieAdminCache')
let html: string | undefined

export const nativeAdminDocumentSource = (uri: string): { html: string; baseUrl: string } | null => {
  if (!native || new URL(uri).protocol !== 'https:') return null
  html ??= native.bootstrap()
  return { html, baseUrl: uri }
}

export const nativeAdminCacheMessage = (text: string, source: string, admin: string): 'preparing' | 'ready' | 'failed' | null => {
  try {
    if (new URL(source).origin !== new URL(admin).origin) return null
    const value = JSON.parse(text) as { type?: unknown; protocol?: unknown; phase?: unknown }
    return value.type === 'nessie:admin-cache' && value.protocol === 1
      && (value.phase === 'preparing' || value.phase === 'ready' || value.phase === 'failed') ? value.phase : null
  } catch { return null }
}
