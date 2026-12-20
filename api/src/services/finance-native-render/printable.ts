import { createHash } from 'node:crypto'
import type { FinanceRenderBlock } from './content.js'
import { FINANCE_NATIVE_RENDER_LIMITS, FinanceNativeRenderError,
  type FinanceNativePrintable, type FinanceNativeRenderAssets,
  type FinanceNativeRenderLayout } from './contract.js'

const BASE_CSS = `@page{size:A4;margin:16mm}*{box-sizing:border-box}
body{font:11pt/1.45 Arial,sans-serif;color:#152235;background:#fff;margin:0}
main{max-width:190mm;margin:auto;padding:8mm}h1{font-size:24pt;line-height:1.2;margin:0 0 8pt}
h2{font-size:13pt;margin:18pt 0 6pt;break-after:avoid}p{margin:0 0 9pt;overflow-wrap:anywhere}
table{width:100%;border-collapse:collapse;margin:8pt 0 14pt;table-layout:fixed;font-size:9pt}
th,td{text-align:left;vertical-align:top;padding:7pt;border-bottom:1px solid #ccd4dc;overflow-wrap:anywhere}
th{background:#edf1f5}thead{display:table-header-group}tr{break-inside:avoid}h1,p,td,th{white-space:pre-wrap}
@media print{main{max-width:none;padding:0}}@media screen{body{padding:16px}}`

function hexToRgbaTint(hex: string, alpha: number): string {
  const clean = hex.replace('#', '')
  const r = parseInt(clean.slice(0, 2), 16)
  const g = parseInt(clean.slice(2, 4), 16)
  const b = parseInt(clean.slice(4, 6), 16)
  return `rgba(${r},${g},${b},${alpha})`
}

function buildStyledCss(input: FinanceNativeRenderLayout): string {
  const appearance = input.appearance
  if (!appearance) return BASE_CSS
  const pageSize = appearance.paperSize === 'Letter' ? 'Letter' : 'A4'
  const accent = /^#[0-9A-Fa-f]{6}$/.test(appearance.accentColor) ? appearance.accentColor : '#152235'
  const tint = hexToRgbaTint(accent, 0.08)
  const logoMaxH = appearance.logoSize === 'small' ? '36pt' : appearance.logoSize === 'large' ? '72pt' : '54pt'
  const logoJustify = appearance.logoPlacement === 'center' ? 'center'
    : appearance.logoPlacement === 'right' ? 'flex-end' : 'flex-start'
  const templateRules = appearance.template === 'modern'
    ? `.doc-header{background:${accent};color:#fff;padding:14pt 16pt;border-radius:4pt;margin-bottom:14pt}`
      + `.doc-header h1{color:#fff}h2{color:${accent};border-bottom:1.5pt solid ${accent};padding-bottom:3pt}`
    : appearance.template === 'minimal'
      ? `.doc-header{border-bottom:1pt solid #d8dee6;padding-bottom:10pt;margin-bottom:14pt}`
        + `h1{font-weight:600;color:#152235}th{background:transparent;border-bottom:1.5pt solid ${accent};color:${accent}}`
      : appearance.template === 'executive'
        ? `.doc-header{border-top:5pt solid ${accent};border-bottom:1pt solid #ccd4dc;padding:12pt 0 10pt;margin-bottom:14pt}`
          + `h1{color:${accent}}h2{color:${accent};text-transform:uppercase;letter-spacing:0.04em;font-size:10pt}`
          + `th{background:${accent};color:#fff}`
        : `.doc-header{border-top:3pt solid ${accent};padding-top:10pt;margin-bottom:12pt}`
          + `h1{color:${accent}}h2{color:${accent}}th{background:${tint}}`
  return `@page{size:${pageSize};margin:16mm}*{box-sizing:border-box}`
    + `body{font:10.5pt/1.45 "Noto Sans",Arial,sans-serif;color:#152235;background:#fff;margin:0}`
    + `main{max-width:190mm;margin:auto;padding:8mm}`
    + `.logo-wrap{display:flex;justify-content:${logoJustify};margin-bottom:10pt}`
    + `.logo-img{max-height:${logoMaxH};max-width:210pt;width:auto;height:auto;object-fit:contain}`
    + `.watermark{padding:5pt 8pt;border:1pt dashed #b91c1c;background:#fef2f2;color:#b91c1c;font-size:9pt;font-weight:700;text-align:center;margin-bottom:10pt;letter-spacing:0.06em}`
    + `h1{font-size:22pt;line-height:1.2;margin:0 0 6pt}`
    + `h2{font-size:12pt;margin:16pt 0 6pt;break-after:avoid}`
    + `p{margin:0 0 8pt;overflow-wrap:anywhere}.note{font-size:8.5pt;color:#4a5568}`
    + `table{width:100%;border-collapse:collapse;margin:8pt 0 14pt;table-layout:fixed;font-size:9pt}`
    + `th,td{text-align:left;vertical-align:top;padding:7pt;border-bottom:1px solid #ccd4dc;overflow-wrap:anywhere}`
    + `th{background:${tint}}thead{display:table-header-group}tr{break-inside:avoid}h1,p,td,th{white-space:pre-wrap}`
    + templateRules
    + `@media print{main{max-width:none;padding:0}}@media screen{body{padding:16px}}`
}

const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

export const financeRenderSha256 = (bytes: string | Buffer): string =>
  createHash('sha256').update(bytes).digest('hex')

export function financeNativePrintable(
  input: FinanceNativeRenderLayout,
  blocks: FinanceRenderBlock[],
  assets?: FinanceNativeRenderAssets,
): FinanceNativePrintable {
  const css = buildStyledCss(input)
  const styleHash = createHash('sha256').update(css).digest('base64')
  const verifiedLogo = assets?.logo ?? null
  if (verifiedLogo && input.appearance?.logo && verifiedLogo.sha256 !== input.appearance.logo.sha256) {
    throw new FinanceNativeRenderError('logo_unavailable')
  }
  const hasLogo = Boolean(verifiedLogo)
  const policy = "default-src 'none'; script-src 'none'; style-src 'sha256-" + styleHash
    + "'; img-src " + (hasLogo ? 'data:' : "'none'")
    + "; font-src 'none'; connect-src 'none'; object-src 'none'; frame-src 'none';"
    + " base-uri 'none'; form-action 'none'"

  const logoHtml = verifiedLogo
    ? `<div class="logo-wrap"><img class="logo-img" src="data:${verifiedLogo.mimeType};base64,${verifiedLogo.bytes.toString('base64')}" alt=""></div>`
    : ''

  const renderedBlocks = blocks.map(block => {
    if (block.kind === 'watermark') return `<div class="watermark">${escape(block.text)}</div>`
    if (block.kind !== 'table') {
      const tag = block.kind === 'title' ? 'h1' : block.kind === 'heading' ? 'h2' : 'p'
      const cls = block.kind === 'note' ? ' class="note"' : ''
      return `<${tag}${cls}>${escape(block.text)}</${tag}>`
    }
    return '<table><thead><tr>' + block.headers.map(cell => '<th scope="col">' + escape(cell) + '</th>').join('')
      + '</tr></thead><tbody>' + block.rows.map(row => '<tr>'
        + row.map(cell => '<td>' + escape(cell) + '</td>').join('') + '</tr>').join('') + '</tbody></table>'
  })

  const body = input.appearance
    ? `${logoHtml}<div class="doc-header">${renderedBlocks.slice(0, blocks[0]?.kind === 'watermark' ? 3 : 2).join('\n')}</div>\n`
      + renderedBlocks.slice(blocks[0]?.kind === 'watermark' ? 3 : 2).join('\n')
    : (logoHtml ? logoHtml + '\n' : '') + renderedBlocks.join('\n')

  const html = '<!doctype html>\n<html lang="' + input.locale + '"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta http-equiv="Content-Security-Policy" content="' + escape(policy) + '">'
    + '<meta name="referrer" content="no-referrer"><title>Nessie Finance document</title>'
    + '<style>' + css + '</style></head><body><main>' + body + '</main></body></html>\n'
  const bytes = Buffer.from(html, 'utf8')
  if (bytes.length > FINANCE_NATIVE_RENDER_LIMITS.outputBytes) {
    throw new FinanceNativeRenderError('render_limit_exceeded')
  }
  return { bytes, contentType: 'text/html; charset=utf-8', sha256: financeRenderSha256(bytes) }
}
