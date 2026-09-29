// Two labelled captures of the menus, set against each other.
//
//   pnpm --filter @nessie/admin test:e2e:sidebar-menus:compare before after
//
// For every menu both captures hold it writes one picture with the two side
// by side, and a report saying what changed in what the menu holds (rows,
// order, depth, state, controls) and where each row's label and height moved.
// It exits non-zero when a menu's structure differs, because a change to
// spacing and type must leave that alone. It needs no server: it reads the
// two folders `run.mjs` wrote.

import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { compareGeometry, compareStructure } from './outline.mjs'
import { OUTPUT_ROOT, labelDirectory } from './paths.mjs'

const [beforeLabel, afterLabel, ...flags] = process.argv.slice(2)
assert.ok(beforeLabel && afterLabel, 'usage: compare.mjs <before label> <after label> [--shared]')
// `--shared` compares the menus both captures hold and says nothing of the
// rest: a capture of some menus set against a capture of all of them.
const sharedOnly = flags.includes('--shared')

const load = async (label) =>
  JSON.parse(await readFile(resolve(labelDirectory(label), 'outline.json'), 'utf8'))

const before = await load(beforeLabel)
const after = await load(afterLabel)
const output = resolve(OUTPUT_ROOT, `compare-${beforeLabel}-${afterLabel}`)
await mkdir(output, { recursive: true })

const keyOf = (capture) => `${capture.viewport}/${capture.state}`
const afterByKey = new Map(after.captures.map((capture) => [keyOf(capture), capture]))

const image = async (label, capture) => {
  const bytes = await readFile(
    resolve(labelDirectory(label), capture.viewport, `${capture.state}.png`),
  )
  return `data:image/png;base64,${bytes.toString('base64')}`
}

const sideBySide = async (page, capture, was, is) => {
  await page.setContent(`<!doctype html>
    <body style="margin:0;padding:24px;background:#fff;font:600 14px system-ui;color:#111">
      <div style="display:flex;gap:32px;align-items:flex-start">
        <figure style="margin:0"><figcaption style="padding-bottom:8px">${beforeLabel}</figcaption>
          <img id="was" src="${was}"></figure>
        <figure style="margin:0"><figcaption style="padding-bottom:8px">${afterLabel}</figcaption>
          <img id="is" src="${is}"></figure>
      </div>
    </body>`)
  // The captures are taken at two device pixels to one; show them at size.
  await page.evaluate(async () => {
    for (const picture of document.images) {
      await picture.decode()
      picture.style.width = `${picture.naturalWidth / 2}px`
    }
  })
  await page.screenshot({
    fullPage: true,
    path: resolve(output, `${capture.viewport}--${capture.state}.png`),
  })
}

const moved = (pair) => pair[0] !== pair[1]
const arrow = (pair) => (moved(pair) ? `${pair[0]} → ${pair[1]}` : `${pair[0]}`)

const browser = await launchBrowser()
const lines = [`# Sidebar menus: ${beforeLabel} against ${afterLabel}`, '']
let structuralChanges = 0
try {
  const context = await browser.newContext({ deviceScaleFactor: 2, viewport: { height: 900, width: 1400 } })
  const page = await context.newPage()
  for (const capture of before.captures) {
    const key = keyOf(capture)
    const match = afterByKey.get(key)
    if (!match && sharedOnly) continue
    lines.push(`## ${key}`, '')
    if (!match) {
      structuralChanges += 1
      lines.push(`Missing from ${afterLabel}.`, '')
      continue
    }
    await sideBySide(page, capture, await image(beforeLabel, capture), await image(afterLabel, match))
    lines.push(`Drawn by the ${capture.drawnBy}, then by the ${match.drawnBy}.`, '')

    const structure = compareStructure(capture, match)
    structuralChanges += structure.length
    lines.push(structure.length === 0
      ? `Structure: unchanged (${capture.items.length} entries).`
      : `Structure: ${structure.length} differences.`, '')
    for (const difference of structure) lines.push(`- \`${difference}\``)
    if (structure.length > 0) lines.push('')

    const geometry = compareGeometry(capture, match).filter((row) =>
      moved(row.labelX) || moved(row.height) || moved(row.font) || moved(row.radius)
        || moved(row.shown) || moved(row.top))
    if (geometry.length === 0) {
      lines.push('Geometry: unchanged.', '')
      continue
    }
    lines.push(
      '| Row | Top | Label starts at | Height | Type | Corner | Shown as |',
      '| --- | --- | --- | --- | --- | --- | --- |',
    )
    for (const row of geometry) {
      lines.push([
        '', row.row, arrow(row.top), arrow(row.labelX), arrow(row.height), arrow(row.font),
        arrow(row.radius), moved(row.shown) ? arrow(row.shown) : '', '',
      ].join(' | ').trim())
    }
    lines.push('')
  }
  await context.close()
} finally {
  await browser.close()
}

await writeFile(resolve(output, 'report.md'), `${lines.join('\n')}\n`)
console.log(`sidebar menus: ${before.captures.length} menus compared, report and pictures in ${output}`)
if (structuralChanges > 0) {
  console.error(`sidebar menus: ${structuralChanges} structural differences — see report.md`)
  process.exitCode = 1
}
