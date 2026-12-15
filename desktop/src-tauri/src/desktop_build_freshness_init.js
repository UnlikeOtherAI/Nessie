(function () {
  if (window.__nessieBuildFreshnessInstalled) return
  if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') return

  const BUILD_CHECK_INTERVAL_MS = 5 * 60 * 1000
  const RELOAD_MARKER = 'nessie.buildFreshnessReloaded'
  const ASSET_SELECTOR = 'script[src], link[rel="stylesheet"][href]'
  const report = (fault) => void window.__nessieReportDesktopBridgeFault?.(fault)

  const absolutePath = (url, baseUrl) => {
    try {
      const parsed = new URL(url, baseUrl)
      return parsed.origin === window.location.origin ? `${parsed.pathname}${parsed.search}` : null
    } catch {
      return null
    }
  }

  const assetSignatureFromDocument = (documentRoot, baseUrl) => {
    const assets = Array.from(documentRoot.querySelectorAll(ASSET_SELECTOR))
      .map((element) =>
        element.tagName === 'SCRIPT'
          ? absolutePath(element.src, baseUrl)
          : absolutePath(element.href, baseUrl),
      )
      .filter(Boolean)

    return Array.from(new Set(assets)).sort().join('|')
  }

  const install = () => {
    if (window.__nessieBuildFreshnessInstalled) return
    const currentSignature = assetSignatureFromDocument(document, window.location.href)
    if (!currentSignature) return
    window.__nessieBuildFreshnessInstalled = true

    let checking = false

    const checkForFreshBuild = async () => {
      if (checking) return
      checking = true
      try {
        let response
        let html
        try {
          response = await fetch('/', {
            cache: 'no-store',
            headers: { Accept: 'text/html' },
          })
          if (response.ok) html = await response.text()
        } catch (error) {
          // Transport failures are exposed as TypeError by fetch and body reads.
          if (error?.name !== 'TypeError' && error?.name !== 'AbortError') report('build_parse')
          return
        }
        if (!response.ok) return

        let latestSignature
        try {
          const parsed = new DOMParser().parseFromString(html, 'text/html')
          latestSignature = assetSignatureFromDocument(parsed, window.location.origin)
        } catch {
          report('build_parse')
          return
        }
        if (!latestSignature) report('build_parse')
        try {
          if (!latestSignature || latestSignature === currentSignature) {
            sessionStorage.removeItem(RELOAD_MARKER)
            return
          }
          if (sessionStorage.getItem(RELOAD_MARKER) === latestSignature) return
          sessionStorage.setItem(RELOAD_MARKER, latestSignature)
        } catch {
          report('build_storage')
          return
        }

        window.location.reload()
      } finally {
        checking = false
      }
    }

    const checkWhenVisible = () => {
      if (document.visibilityState === 'visible') void checkForFreshBuild()
    }

    window.addEventListener('focus', checkWhenVisible)
    window.addEventListener('pageshow', checkWhenVisible)
    document.addEventListener('visibilitychange', checkWhenVisible)
    window.setInterval(checkWhenVisible, BUILD_CHECK_INTERVAL_MS)
  }

  const installSafely = () => {
    try {
      install()
    } catch {
      report('build_listener')
    }
  }

  try {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', installSafely, { once: true })
    } else {
      installSafely()
    }
  } catch {
    report('build_listener')
  }
})()
