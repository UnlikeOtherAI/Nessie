import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { REPO_ROOT } from '../navigation/lib/config.mjs'

const require = createRequire(resolve(REPO_ROOT, 'api/package.json'))
const sharp = require('sharp')
const root = process.env.FINANCE_EVIDENCE_DIR
if (!root) throw new Error('Set FINANCE_EVIDENCE_DIR to the shared-help artifact root')
const read = async file => JSON.parse(await readFile(resolve(root, file), 'utf8'))
const output = resolve(root, 'pr')
await mkdir(output, { recursive: true })
const before = await read('before/results.json'), after = await read('after/results.json')
if (before.results.length !== 1094 || after.results.length !== 1094) throw new Error('Complete paired sweeps required')
const uploaded = process.argv.indexOf('--uploaded-body')
if (uploaded >= 0) {
  const body = await readFile(process.argv[uploaded + 1], 'utf8')
  const index = await read('pr/index.json')
  let final = await readFile(resolve(output, 'body.md'), 'utf8')
  for (const name of index.images) {
    const stem = name.replace('.jpg', '')
    const appended = new RegExp(`!\\[Finance screenshot ${stem}\\]\\((https://[^)]+)\\)`).exec(body)
    const definition = new RegExp(`\\[${stem}\\]: (https://\\S+)`).exec(body)
    const url = appended?.[1] ?? definition?.[1]
    if (!url?.includes('github.com/user-attachments/')) throw new Error(`Missing uploaded attachment ${name}`)
    final = final.replace(`[${stem}]: ./${name}`, `[${stem}]: ${url}`)
  }
  if (final.includes(']: ./')) throw new Error('Unresolved screenshot paths')
  await writeFile(resolve(output, 'final-body.md'), final)
  console.log('Resolved all screenshot references to GitHub attachments')
} else {
  const rows = [], images = []
  const states = after.results.map(item => ({ ...item, before: `before/${item.id}-${item.width}.png`,
    after: `after/${item.id}-${item.width}.png` }))
  for (const width of [1280, 390]) for (const mode of ['help', 'chat']) states.push({
    id: `overview-${mode}-open`, width, before: `before-focused/overview-${mode}-${width}.png`,
    after: `focused/overview-${mode}-${width}.png`,
  })
  for (const width of [1280, 390]) {
    const changed = []
    for (const item of states.filter(item => item.width === width)) {
      const left = await sharp(resolve(root, item.before)).ensureAlpha().raw().toBuffer()
      const right = await sharp(resolve(root, item.after)).ensureAlpha().raw().toBuffer()
      if (!left.equals(right)) changed.push(item)
    }
    const tileWidth = width === 1280 ? 640 : 390
    const tileHeight = width === 1280 ? 450 : 900
    for (let offset = 0; offset < changed.length; offset += 32) {
      const batch = changed.slice(offset, offset + 32)
      const sheet = `${width === 1280 ? 'd' : 'p'}${(offset / 32).toString(36)}`
      for (const side of ['before', 'after']) {
        const overlays = []
        for (const [index, item] of batch.entries()) {
          const left = index % 4 * tileWidth, top = Math.floor(index / 4) * (tileHeight + 28)
          overlays.push({ left, top, input: Buffer.from(`<svg width="${tileWidth}" height="28">`
            + '<rect width="100%" height="100%" fill="#eef2f7"/>'
            + `<text x="7" y="19" font-family="monospace" font-size="10">${item.id} · ${width}px · ${side}</text></svg>`) })
          overlays.push({ left, top: top + 28, input: await sharp(resolve(root, item[side]))
            .resize(tileWidth, tileHeight, { fit: 'contain', position: 'top', background: '#fff' }).toBuffer() })
        }
        const name = `${side === 'before' ? 'b' : 'a'}${sheet}.jpg`
        await sharp({ create: { width: tileWidth * 4, height: Math.ceil(batch.length / 4) * (tileHeight + 28),
          channels: 3, background: '#fff' } }).composite(overlays).jpeg({ quality: 82 }).toFile(resolve(output, name))
        images.push(name)
      }
      rows.push(...batch.map(item => ({ ...item, sheet })))
    }
  }
  const body = [
    '## Summary', '',
    'Finance uses Nessie’s standard page Help and automatic assistant. Remove the prototype’s duplicate right panes, phone Help drawers and embedded chat controls; place each page’s authored guidance in the shared Help rail. Pages without guidance use the existing assistant doorway.', '',
    'All Finance routes use the shell’s existing WebMCP/page-tool SDK. Native buttons, fields, selects, checkboxes and navigation keep their real React handlers and stale-reference fences. Finance remains mock-only; the native file picker remains a human action.', '',
    'The shared touch Checkbox now paints its native input above its own stretched label, inside the row’s stacking context. This restores native WebMCP hit testing while preserving the human label target and the SDK’s covered-target refusal.', '',
    '## Testing', '',
    `Maxis / Windows, headless Chrome: all 1,094 layouts at base \`${before.revision}\` and product \`${after.revision}\`. Each final page’s ordinary visible controls are compared to distinct advertised WebMCP references. No runtime errors, backend requests or horizontal page overflow.`, '',
    'Focused flows exercise shared Help, automatic assistant connection recovery, pages without guidance, WebMCP inspect/fill/Clear filters/select/scroll/checkbox, human label clicks and stale-ref rejection/reinspection at desktop and phone widths. Admin unit suite, typecheck, source parity, translation, navigation and focused lint checks pass.', '',
    'The fixture supplies sign-in and a native WebMCP producer; it does not prove live SSO, inference, a native installation or a financial integration. Imported financial guidance remains English under the approved mock-copy exception.', '',
    '## Screenshots', '',
    'Matching Nessie theme and viewports. Only visibly changed page/state/device pairs are enumerated. Each sheet labels its source IDs; the repeated sheet contains the labelled state for that row. The focused Help-open pair invokes the same shared Help action: before this change Finance supplies no guidance to that rail, so it shows the generic assistant. Screenshots are uploaded attachments, never repository assets.', '',
    ...[1280, 390].flatMap(width => [
      `<details><summary>${width}px changed pages</summary>`, '', '| Before | After |', '| --- | --- |',
      ...rows.filter(row => row.width === width).map((row, index) =>
        `|**${row.id}**<br>![${width === 1280 ? 'D' : 'P'}${index + 1}][b${row.sheet}]|![${width === 1280 ? 'D' : 'P'}${index + 1}][a${row.sheet}]|`),
      '', '</details>', '',
    ]),
    ...images.map(name => `[${name.replace('.jpg', '')}]: ./${name}`), '',
  ].join('\n')
  if (body.length > 64000) throw new Error(`PR description too long: ${body.length}`)
  await writeFile(resolve(output, 'body.md'), body)
  await writeFile(resolve(output, 'index.json'), JSON.stringify({ before: before.revision,
    after: after.revision, rows, images }, null, 2))
  console.log(`${rows.length} changed states; ${images.length} attachments; ${body.length} body characters`)
}
