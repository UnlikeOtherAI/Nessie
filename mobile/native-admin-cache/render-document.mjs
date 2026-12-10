import { createReleaseResources, installReleaseResources } from './release-resources.mjs'

export function renderAdminDocument(files, linkedSources = null, options = null) {
  const resources = createReleaseResources(files, location.origin, linkedSources, options)
  installReleaseResources(resources)
  const entry = files.find(file => file.path === '/index.html')
  const html = resources.html(new TextDecoder().decode(entry.bytes))
  document.open(); document.write(html); document.close()
  globalThis.__nessieNativeAdminDocumentReady?.()
}
