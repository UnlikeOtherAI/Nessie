/** The body is already sanitized server-side. This policy also fences older stored HTML. */
export const emailHtmlDocument = (
  html: string,
  imagesLoaded: boolean,
  renderId: ReturnType<Crypto['randomUUID']>,
  inlineDataImages = false,
  darkContrast = false,
): string => {
  const content = html.replaceAll('type="text/x-nessie-email"', 'type="text/css"')
  const imageSources = [imagesLoaded ? 'https: http: blob:' : '', inlineDataImages ? 'data:' : ''].filter(Boolean).join(' ')
  const policy = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; "
    + `img-src ${imageSources || "'none'"}; `
    + "base-uri 'none'; form-action 'none'; frame-src 'none'"
  const surface = darkContrast ? 'background: #14181f; color: #e5e7eb;' : 'background: white;'
  const bodyColor = darkContrast ? '#e5e7eb' : '#182231'
  const linkColor = darkContrast ? '#7cb3ff' : '#1a66d9'
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
html, body { margin: 0 !important; padding: 0 !important; min-height: 0 !important;
height: auto !important; overflow: hidden !important; ${surface} }
body { font: 15px/1.65 Arial, sans-serif; color: ${bodyColor}; }
#nessie-email-content { display: flow-root; width: 100%; transform-origin: top left; overflow-wrap: anywhere; }
img { max-width: 100%; height: auto; } img[data-blocked-src] { display: none !important; }
table { max-width: 100%; } a[href] { color: ${linkColor}; text-decoration: underline; }
pre { white-space: pre-wrap; } blockquote { margin-inline: 1em; }
</style></head><body><div id="nessie-email-content" data-nessie-email-render="${renderId}"
dir="auto">${content}</div></body></html>`
}
