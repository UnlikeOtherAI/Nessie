// Compare already-captured PNGs; this never substitutes for actual route capture.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'

const [beforeDir, afterDir, output] = process.argv.slice(2)
assert.ok(beforeDir && afterDir && output, 'Pass before directory, after directory and manifest path')
const names = (await readdir(beforeDir)).filter((name) => name.endsWith('.png') && !name.includes('failure')).sort()
assert.ok(names.length, 'Baseline screenshots must exist')
const browser = await launchBrowser()
try {
  const page = await browser.newPage()
  const manifest = []
  for (const name of names) {
    const before = await readFile(resolve(beforeDir, name))
    const after = await readFile(resolve(afterDir, name))
    const comparison = await page.evaluate(async ([left, right]) => {
      const pixels = async (encoded) => {
        const binary = Uint8Array.from(atob(encoded), (value) => value.charCodeAt(0))
        const image = await createImageBitmap(new Blob([binary], { type: 'image/png' }))
        const canvas = new OffscreenCanvas(image.width, image.height)
        const context = canvas.getContext('2d')
        context.drawImage(image, 0, 0)
        return { width: image.width, height: image.height,
          values: context.getImageData(0, 0, image.width, image.height).data }
      }
      const a = await pixels(left)
      const b = await pixels(right)
      if (a.width !== b.width || a.height !== b.height) {
        return { before: [a.width, a.height], after: [b.width, b.height] }
      }
      let changedPixels = 0
      let maximumChannelDelta = 0
      for (let index = 0; index < a.values.length; index += 4) {
        let changed = false
        for (let channel = 0; channel < 4; channel++) {
          const delta = Math.abs(a.values[index + channel] - b.values[index + channel])
          maximumChannelDelta = Math.max(maximumChannelDelta, delta)
          changed ||= delta > 0
        }
        if (changed) changedPixels++
      }
      return { width: a.width, height: a.height, changedPixels, maximumChannelDelta }
    }, [before.toString('base64'), after.toString('base64')])
    manifest.push({ name, beforeSha256: createHash('sha256').update(before).digest('hex'),
      afterSha256: createHash('sha256').update(after).digest('hex'), ...comparison })
  }
  await writeFile(resolve(output), `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(JSON.stringify(manifest.map(({ name, changedPixels }) => ({ name, changedPixels }))))
} finally {
  await browser.close()
}
