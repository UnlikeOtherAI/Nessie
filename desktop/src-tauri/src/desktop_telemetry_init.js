(function () {
  window.__nessieReportDesktopBridgeFault = async (fault) => {
    try {
      await window.__TAURI__?.core?.invoke?.('desktop_report_bridge_fault', { fault })
    } catch {
      // Reporting is best-effort during WebView startup and shutdown.
    }
  }
})()
