const remoteUrlInAttrRe = new RegExp(
  '\\b(?:src|srcset|poster|background)\\s*=\\s*(?:"\\s*https?://[^"]*"|\'\\s*https?://[^\']*\'|https?://[^\\s>]+)',
  'i',
)
const remoteUrlInCssRe = /url\(\s*(?:"|')?\s*https?:\/\//i

export function hasRemoteImagesInHtml(html: string): boolean {
  return remoteUrlInAttrRe.test(html) || remoteUrlInCssRe.test(html) || /data-blocked-src\s*=/i.test(html)
}

const unsafeSchemeAttrRe = new RegExp(
  '(href|src|action)\\s*=\\s*(?:"\\s*(?:javascript|vbscript):[^"]*"|\'\\s*(?:javascript|vbscript):[^\']*\')',
  'gi',
)

const remoteAssetAttrRe = new RegExp(
  '(<(?:img|source|video|input)\\b[^>]*?)\\s+(src|srcset|poster)\\s*=\\s*'
  + '("(\\s*https?://[^"]*)"|\'(\\s*https?://[^\']*)\'|(\\s*https?://[^\\s>]+))',
  'gi',
)

function stripDangerousMarkup(html: string): string {
  return html
    .replaceAll('type="text/x-nessie-email"', 'type="text/css"')
    .replace(/<(script|iframe|object|embed|applet|base|form)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|object|embed|applet|base|form|meta)\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(unsafeSchemeAttrRe, '$1="#"')
}

function blockRemoteAssets(html: string): string {
  return html
    .replace(remoteAssetAttrRe, '$1 data-nessie-blocked="1"')
    .replace(
      /\s+background\s*=\s*(?:"\s*https?:\/\/[^"]*"|'\s*https?:\/\/[^']*'|https?:\/\/[^\s>]+)/gi,
      '',
    )
    .replace(/url\(\s*(?:"|')?\s*https?:\/\/[^)]+\)/gi, 'none')
}

export function buildSandboxedEmailHtml(
  html: string,
  options: { loadRemoteImages: boolean; darkPaper: boolean },
): string {
  const sanitized = stripDangerousMarkup(html)
  const content = options.loadRemoteImages ? sanitized : blockRemoteAssets(sanitized)
  const imgSrc = options.loadRemoteImages ? 'https: http: data:' : 'data:'
  const policy = [
    "default-src 'none'",
    "script-src 'none'",
    "style-src 'unsafe-inline'",
    `img-src ${imgSrc}`,
    "font-src 'none'",
    "connect-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
  const bg = options.darkPaper ? '#141923' : '#ffffff'
  const fg = options.darkPaper ? '#e8ecf4' : '#182231'
  const linkColor = options.darkPaper ? '#7fb2ff' : '#1a66d9'
  const quoteBorder = options.darkPaper ? '#3a465c' : '#d0d7de'
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=2.0">
<style>
html, body {
  margin: 0 !important;
  padding: 0 !important;
  background: ${bg};
  color: ${fg};
  font: 15px/1.6 sans-serif;
  overflow-wrap: anywhere;
  word-break: break-word;
}
#nessie-email-root {
  padding: 10px 12px;
  box-sizing: border-box;
  width: 100%;
}
img { max-width: 100%; height: auto; }
img[data-nessie-blocked], img[data-blocked-src] { display: none !important; }
table { max-width: 100% !important; width: auto !important; border-collapse: collapse; }
a[href] { color: ${linkColor}; text-decoration: underline; }
pre { white-space: pre-wrap; overflow-x: auto; }
blockquote {
  margin: 8px 0 8px 4px;
  padding-left: 10px;
  border-left: 2px solid ${quoteBorder};
}
</style>
</head>
<body><div id="nessie-email-root" dir="auto">${content}</div></body>
</html>`
}

export function estimateEmailHtmlHeight(html: string): number {
  const textOnly = html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const breaks = (html.match(/<(?:br|p|div|tr|li|h[1-6]|blockquote)\b/gi) ?? []).length
  const images = (html.match(/<img\b/gi) ?? []).length
  const lines = Math.max(2, Math.ceil(textOnly.length / 44) + Math.ceil(breaks * 0.7))
  const estimated = 40 + lines * 22 + images * 120
  return Math.max(160, Math.min(620, estimated))
}

export function splitPlainTextQuotes(body: string): { mainText: string; quotedText: string } {
  const lines = body.split(/\r?\n/)
  const markerIndex = lines.findIndex((line, index) => {
    const trimmed = line.trim()
    if (index > 0 && /^On .+ wrote:\s*$/i.test(trimmed)) return true
    if (index > 0 && /^-{2,}\s*(?:Original Message|Forwarded message)\s*-{2,}$/i.test(trimmed)) return true
    if (trimmed.startsWith('>') && lines.slice(index).filter(l => l.trim().startsWith('>')).length >= 2) return true
    return false
  })
  if (markerIndex <= 0) return { mainText: body.trim(), quotedText: '' }
  return {
    mainText: lines.slice(0, markerIndex).join('\n').trim(),
    quotedText: lines.slice(markerIndex).join('\n').trim(),
  }
}
