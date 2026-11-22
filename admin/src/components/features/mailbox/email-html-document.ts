/** The body is already sanitized server-side. This policy also fences older stored HTML. */
export const emailHtmlDocument = (
  html: string, imagesLoaded: boolean, renderId: ReturnType<Crypto['randomUUID']>, inlineDataImages = false,
): string => {
  const content = html.replaceAll('type="text/x-nessie-email"', 'type="text/css"')
  const imageSources = [imagesLoaded ? 'https: http: blob:' : '', inlineDataImages ? 'data:' : ''].filter(Boolean).join(' ')
  const policy = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; "
    + `img-src ${imageSources || "'none'"}; `
    + "base-uri 'none'; form-action 'none'; frame-src 'none'"
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
html, body { margin: 0 !important; padding: 0 !important; min-height: 0 !important;
height: auto !important; overflow: hidden !important; background: white; }
body { font: 15px/1.65 Arial, sans-serif; color: #182231; }
#nessie-email-content { display: flow-root; width: 100%; transform-origin: top left; overflow-wrap: anywhere; }
img { max-width: 100%; height: auto; } img[data-blocked-src] { display: none !important; }
table { max-width: 100%; } a[href] { color: #1a66d9; text-decoration: underline; }
pre { white-space: pre-wrap; } blockquote { margin-inline: 1em; }
</style></head><body><div id="nessie-email-content" data-nessie-email-render="${renderId}"
dir="auto">${content}</div></body></html>`
}
