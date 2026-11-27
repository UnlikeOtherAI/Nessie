import { createHash } from 'node:crypto'
import type { FinanceRenderBlock } from './content.js'
import { FINANCE_NATIVE_RENDER_LIMITS, FinanceNativeRenderError,
  type FinanceNativePrintable, type FinanceNativeRenderLayout } from './contract.js'

const CSS = `@page{size:A4;margin:16mm}*{box-sizing:border-box}
body{font:11pt/1.45 Arial,sans-serif;color:#152235;background:#fff;margin:0}
main{max-width:190mm;margin:auto;padding:8mm}h1{font-size:24pt;line-height:1.2;margin:0 0 8pt}
h2{font-size:13pt;margin:18pt 0 6pt;break-after:avoid}p{margin:0 0 9pt;overflow-wrap:anywhere}
table{width:100%;border-collapse:collapse;margin:8pt 0 14pt;table-layout:fixed;font-size:9pt}
th,td{text-align:left;vertical-align:top;padding:7pt;border-bottom:1px solid #ccd4dc;overflow-wrap:anywhere}
th{background:#edf1f5}thead{display:table-header-group}tr{break-inside:avoid}h1,p,td,th{white-space:pre-wrap}
@media print{main{max-width:none;padding:0}}@media screen{body{padding:16px}}`
const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

export const financeRenderSha256 = (bytes: string | Buffer): string =>
  createHash('sha256').update(bytes).digest('hex')

export function financeNativePrintable(input: FinanceNativeRenderLayout,
  blocks: FinanceRenderBlock[]): FinanceNativePrintable {
  const styleHash = createHash('sha256').update(CSS).digest('base64')
  const policy = "default-src 'none'; script-src 'none'; style-src 'sha256-" + styleHash
    + "'; img-src 'none'; font-src 'none'; connect-src 'none'; object-src 'none'; frame-src 'none';"
    + " base-uri 'none'; form-action 'none'"
  const body = blocks.map(block => {
    if (block.kind !== 'table') {
      const tag = block.kind === 'title' ? 'h1' : block.kind === 'heading' ? 'h2' : 'p'
      return '<' + tag + '>' + escape(block.text) + '</' + tag + '>'
    }
    return '<table><thead><tr>' + block.headers.map(cell => '<th scope="col">' + escape(cell) + '</th>').join('')
      + '</tr></thead><tbody>' + block.rows.map(row => '<tr>'
        + row.map(cell => '<td>' + escape(cell) + '</td>').join('') + '</tr>').join('') + '</tbody></table>'
  }).join('\n')
  const html = '<!doctype html>\n<html lang="' + input.locale + '"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta http-equiv="Content-Security-Policy" content="' + escape(policy) + '">'
    + '<meta name="referrer" content="no-referrer"><title>Nessie Finance document</title>'
    + '<style>' + CSS + '</style></head><body><main>' + body + '</main></body></html>\n'
  const bytes = Buffer.from(html, 'utf8')
  if (bytes.length > FINANCE_NATIVE_RENDER_LIMITS.outputBytes) {
    throw new FinanceNativeRenderError('render_limit_exceeded')
  }
  return { bytes, contentType: 'text/html; charset=utf-8', sha256: financeRenderSha256(bytes) }
}
