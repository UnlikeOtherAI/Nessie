(() => {
  let sent = false
  let authAnswered = false
  let summariesAnswered = false
  const originalFetch = window.fetch
  window.fetch = async (...args) => {
    const response = await originalFetch(...args)
    const input = args[0] instanceof Request ? args[0].url : String(args[0])
    const path = new URL(input, location.href).pathname
    if (path === '/api/auth/me') authAnswered = true
    if (path.endsWith('/conversation-summaries')) summariesAnswered = true
    return response
  }
  const report = (sample) => originalFetch('/api/__native-cache-evidence', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sample),
  })
  const cacheReady = async (version) => {
    const deadline = Date.now() + 180_000
    while (Date.now() < deadline) {
      const state = await new Promise((done) => {
        const target = navigator.serviceWorker?.controller
        if (!target) { done(null); return }
        const channel = new MessageChannel()
        const timer = setTimeout(() => { channel.port1.close(); done(null) }, 1_000)
        channel.port1.onmessage = ({ data }) => { clearTimeout(timer); channel.port1.close(); done(data) }
        try { target.postMessage({ type: 'nessie.native-admin-cache', action: 'status' }, [channel.port2]) }
        catch { clearTimeout(timer); channel.port1.close(); done(null) }
      })
      if (state?.ok && state.protocol === 1 && state.active === version) {
        await report({ kind: 'cache-ready', atMs: Date.now(), version, state })
        return
      }
      await new Promise((done) => setTimeout(done, 1_000))
    }
  }
  const check = () => {
    if (sent) return
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let node
    while ((node = walker.nextNode())) {
      if (node.textContent !== 'CTO conversation 1' || !node.parentElement.getClientRects().length) continue
      const bounds = node.parentElement.getBoundingClientRect()
      if (bounds.bottom <= 0 || bounds.top >= innerHeight) continue
      sent = true
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const version = document.querySelector('meta[name="nessie-admin-release"]')?.content ?? null
        void report({ kind: 'usable', atMs: Date.now(), timeOrigin: performance.timeOrigin,
          usableMs: performance.now(), authAnswered, summariesAnswered, version,
          paints: performance.getEntriesByType('paint').map((entry) => entry.toJSON()),
          navigation: performance.getEntriesByType('navigation').map((entry) => entry.toJSON()),
          controlled: Boolean(navigator.serviceWorker?.controller) }).catch(() => undefined)
        void cacheReady(version).catch(() => undefined)
      }))
      break
    }
  }
  addEventListener('DOMContentLoaded', () => {
    new MutationObserver(check).observe(document.body, { childList: true, subtree: true, attributes: true })
    check()
  })
})()
