const BOOT_MARKER = '__boot'

/** The address of a document the app asks for again. Each attempt has its own, so the WebView loads it. */
export const bootDocumentUrl = (document: URL, attempt: number): string => {
  const url = new URL(document)
  url.searchParams.set(BOOT_MARKER, String(attempt))
  return url.toString()
}

/**
 * Takes that marker off again before the page reads its own address: with it, `/channels?__boot=2` is not
 * the Channels list to the page or to the app's screens. It goes past react-native-webview's wrapper around
 * `replaceState`, which would report the document as loaded before it is.
 */
export const forgetBootMarkerScript = `(function () {
  try {
    var url = new URL(window.location.href);
    if (!url.searchParams.has('${BOOT_MARKER}')) return;
    url.searchParams.delete('${BOOT_MARKER}');
    window.History.prototype.replaceState.call(
      window.history, window.history.state, '', url.pathname + url.search + url.hash);
  } catch (e) {}
})();
`
