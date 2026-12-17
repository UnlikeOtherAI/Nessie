import { loadLinkedModuleSources } from './release-resources.mjs'
import { renderAdminDocument } from './render-document.mjs'

const PREVIEW_CACHE_PREFIX = 'nessie-native-preview-'

const prunePreviewCaches = async (keepCacheName) => {
  if (typeof caches === 'undefined') return
  const names = await caches.keys()
  await Promise.allSettled(
    names
      .filter(name => name.startsWith(PREVIEW_CACHE_PREFIX) && name !== keepCacheName)
      .map(name => caches.delete(name)),
  )
}

// Pull bounded chunks from the signed app bundle before mounting the real admin at its HTTPS origin.
export async function start({size, sha256}) {
  const post = (phase) => window.ReactNativeWebView.postMessage(JSON.stringify({
    type: 'nessie:admin-cache', protocol: 1, phase,
  }))
  post('preparing')
  try {
    const chunks = []
    const documentId = crypto.randomUUID()
    for (let offset = 0; offset < size;) {
      const block = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Device preview read timed out')), 15000)
        window.__nessiePreviewBlock = (id, start, data) => {
          if (id !== documentId || start !== offset) return
          clearTimeout(timer)
          if (data) {
            if (typeof Uint8Array.fromBase64 === 'function') resolve(Uint8Array.fromBase64(data))
            else {
              const binary = atob(data)
              const bytes = new Uint8Array(binary.length)
              for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
              resolve(bytes)
            }
          }
          else reject(new Error('Device preview unavailable'))
        }
        window.ReactNativeWebView.postMessage(JSON.stringify({type:'nessie:preview-block', documentId, offset}))
      })
      chunks.push(block)
      offset += block.length
    }
    delete window.__nessiePreviewBlock
    const blob = new Blob(chunks)
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
    if (blob.size !== size || Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== sha256) {
      throw new Error('Device preview integrity mismatch')
    }
    const bytes = new Uint8Array(await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
    const end = 4 + new DataView(bytes.buffer).getUint32(0)
    const index = JSON.parse(new TextDecoder().decode(bytes.subarray(4, end)))
    const files = index.map(([path, type, offset, length]) => ({
      path, type, bytes: bytes.subarray(end + offset, end + offset + length),
    }))
    const cacheBase = PREVIEW_CACHE_PREFIX + sha256
    const linkedSources = await loadLinkedModuleSources(files, cacheBase).catch(() => null)
    renderAdminDocument(files, linkedSources)
    void prunePreviewCaches(cacheBase + '-linked-v1').catch(() => undefined)
    post('ready')
  } catch { delete window.__nessiePreviewBlock; post('failed') }
}
