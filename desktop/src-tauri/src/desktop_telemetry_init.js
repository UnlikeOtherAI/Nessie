(function () {
  const seen = new Set()
  window.__nessieReportDesktopBridgeFault = async (fault) => {
    if (seen.has(fault) || seen.size >= 8) return
    seen.add(fault)
    try {
      if (typeof window.__TAURI__?.core?.invoke === 'function') {
        await window.__TAURI__.core.invoke('desktop_report_bridge_fault', { fault })
        return
      }
    } catch {
      // The hosted error listener can still register a generic bridge fault.
    }
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('Desktop bridge fault') }))
  }
})()
