// The WebView navigation seam. The hosted admin owns all route knowledge;
// these scripts are pure transport onto the two callbacks the admin's
// NativePhoneNavigationBridge publishes:
//   window.__nessieSelectTab(path)  — native tab bar taps (select/reselect)
//   window.__nessieNativeBack()     — Android hardware Back
// An early tap waits for the router in this document. A later tap supersedes it.
export const nativeSelectTabScript = (path: string): string => `(function(path){
  window.__nessiePendingTab=path;
  if(window.__nessiePendingTabTimer) clearTimeout(window.__nessiePendingTabTimer);
  function select(attempt){
    if(window.__nessiePendingTab!==path) return;
    var navigate=window.__nessieSelectTab || window.__nessieNavigate;
    if(navigate){window.__nessiePendingTabTimer=0; delete window.__nessiePendingTab; navigate(path);return}
    if(attempt<100) window.__nessiePendingTabTimer=setTimeout(function(){select(attempt+1)},50);
  }
  select(0);
})(${JSON.stringify(path)});`

export const nativeBackScript = (): string =>
  'window.__nessieNativeBack && window.__nessieNativeBack();'

// Every Android form factor installs the hardware Back listener — a phone,
// an Android tablet, everything. It used to install only when the iOS-only
// `allowsBackForwardNavigationGestures` WebView prop read false, which on
// Android happened to be `true` past the 600dp tablet breakpoint even though
// that prop does nothing on Android; the two were never related, and the
// coupling meant an Android tablet had no in-app Back at all — the key
// backgrounded the app from any depth. iOS has no hardware Back key and never
// calls this.
export const shouldInstallNativeBackHandler = (isAndroid: boolean): boolean =>
  isAndroid

// Android hardware Back. The admin reports `nessie:back-state` per route; the
// key is consumable only when the LATEST state the page reported says the
// current route has an in-app parent (depth > 0, or an open overlay/nested
// stage once `resolveBack()` backs this). At a tab root the handler returns
// false so the platform default (background/exit) applies.
export const shouldConsumeNativeBack = (hasBackDepth: boolean): boolean =>
  hasBackDepth

/** Menus consume Back on phone and tablet, even when the current route is a root. */
export const nativeHardwareBackScript = (hasBackDepth: boolean, menuActive: boolean): string | null =>
  menuActive ? 'window.__nessieCloseTransientMenus && window.__nessieCloseTransientMenus();'
    : shouldConsumeNativeBack(hasBackDepth) ? nativeBackScript() : null
