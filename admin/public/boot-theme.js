// The first paint's theme and reading size, decided before React exists.
//
// This lives in `public/` — a separate same-origin file — rather than inline in
// index.html, and that is the whole point of the file. The admin is served with
// an enforcing `script-src 'self' 'wasm-unsafe-eval'`
// (infrastructure/docker/admin-nginx.conf), which has no 'unsafe-inline' and no
// nonce, so an inline <script> in the entry document is *refused* in production
// while working perfectly in dev. That is exactly how this ran for two weeks:
// every reload of the web app and of both desktop wrappers painted the bare
// :root palette — the purple one — and repainted in the person's own theme once
// ThemeProvider mounted. Keep this out of index.html; a test pins it.
//
// The tag that loads it is a classic, blocking <script src> in <head>: a module
// script would be deferred and could not beat the first paint.
;(function () {
  // `choice` is what they picked, `applied` is what was last on screen, and
  // `css` is the organisation palette's rule — a hint only, replaced by the
  // API's answer on every load.
  // docs/plans/2026-09-05-organisation-custom-theme.md §4.2
  var choice = null
  var applied = null
  var css = null
  try {
    choice = localStorage.getItem('nessie.theme.choice')
    applied = localStorage.getItem('nessie.theme.applied')
    css = localStorage.getItem('nessie.theme.css')
  } catch (e) {}
  var systemTheme =
    window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'midnight'
      : 'daylight'
  var themes = [
    'nessie',
    'nebula',
    'midnight',
    'daylight',
    'blckwhte',
    'forest',
    'ocean',
    'sunset',
    'rose',
    'graphite',
    'sandstone',
    'contrast',
  ]
  if (choice === 'system') {
    document.documentElement.dataset.theme = systemTheme
  } else if ((applied === 'organization' || /^custom:[0-9a-f-]{36}$/.test(applied || '')) && css) {
    var style = document.createElement('style')
    style.id = 'nessie-organization-theme'
    style.textContent = css
    document.head.appendChild(style)
    document.documentElement.dataset.theme = applied
  } else {
    document.documentElement.dataset.theme =
      applied && themes.indexOf(applied) >= 0 ? applied : 'nessie'
  }

  // Same idea for reading size. All type is rem-based, so the root font-size is
  // the whole page's scale: without this a "Large" reader gets one full paint
  // at 16px and a reflow once React mounts.
  // This map is ROOT_FONT_SIZE in src/providers/FontScaleProvider.tsx — the
  // provider is the only writer of `nessie.fontScale`, this is the only
  // pre-paint reader, and the two maps must be changed together.
  var fontScales = { small: '14px', medium: '16px', large: '18px' }
  var fontScale = null
  try {
    fontScale = localStorage.getItem('nessie.fontScale')
  } catch (e) {}
  if (fontScale && fontScales[fontScale]) {
    document.documentElement.style.fontSize = fontScales[fontScale]
  }
})()
