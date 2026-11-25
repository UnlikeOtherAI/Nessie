import { requireOptionalNativeModule } from 'expo-modules-core'

type CacheModule = { bootstrap: () => string; previewBlock: (offset: number) => Promise<string> }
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

export const respondToPreviewBlock = (text: string, source: string, admin: string, inject: (s: string) => void) => {
  if (!native || process.env.EXPO_PUBLIC_RELEASE_CHANNEL !== 'direct' || process.env.EXPO_PUBLIC_NATIVE_CHAT_PREVIEW !== '1'
    || !text.includes('nessie:preview-block')) return false
  try {
    if (new URL(source).origin !== new URL(admin).origin) return false
    const { type, documentId, offset } = JSON.parse(text)
    if (type !== 'nessie:preview-block' || typeof documentId !== 'string' || !/^[a-f0-9-]{36}$/.test(documentId)
      || !Number.isSafeInteger(offset) || offset < 0 || offset >= 256 * 1024 * 1024) return false
    void native.previewBlock(offset).catch(() => '').then(data => {
      inject(`window.__nessiePreviewBlock?.(${JSON.stringify(documentId)},${offset},${JSON.stringify(data)})`)
    })
    return true
  } catch { return false }
}
