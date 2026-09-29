// The icon library beside the marks it replaces, as one picture.
//
//   pnpm --filter @nessie/admin test:e2e:icon-library
//
// The sheet (`fixture.tsx`) renders the menus' own exports in one column and
// the library's drawing in the next. This run asserts what the library
// promises — every name draws, at the size asked for, with one line weight —
// and writes the picture a person judges the drawings by. It needs no API or
// database.

import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const outDir = resolve(REPO_ROOT, 'e2e/screenshots/icon-library')

const admin = await startAdmin()
const browser = await launchBrowser()
try {
  const context = await browser.newContext({ deviceScaleFactor: 2, viewport: { height: 1000, width: 900 } })
  const page = await context.newPage()
  page.setDefaultNavigationTimeout(180_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  await page.goto(`${ADMIN_URL}/e2e/icon-library/index.html`)
  await page.locator('[data-mark]').first().waitFor()
  await page.waitForTimeout(400)
  assert.equal(errors.length, 0, `icon sheet errors: ${errors.join(' | ')}`)

  const marks = await page.evaluate(() => Array.from(document.querySelectorAll('[data-mark]')).map((row) => {
    const drawing = row.querySelector('[data-library] [data-drawn] svg')
    const box = drawing?.getBoundingClientRect()
    return {
      height: box ? Math.round(box.height) : null,
      line: drawing
        ? Number(drawing.getAttribute('stroke-width')) * (box.width / 24)
        : null,
      name: row.getAttribute('data-mark'),
      named: drawing?.getAttribute('data-icon') ?? null,
      now: Boolean(row.querySelector('[data-now] [data-drawn]')?.firstElementChild),
      width: box ? Math.round(box.width) : null,
    }
  }))
  assert.ok(marks.length >= 45, `the sheet lost marks: only ${marks.length} drawn`)
  for (const mark of marks) {
    assert.equal(mark.named, mark.name, `${mark.name}: the library drew nothing under that name`)
    assert.ok(mark.now, `${mark.name}: the mark it replaces did not draw`)
    assert.equal(mark.width, mark.height, `${mark.name}: a mark is square`)
    assert.ok([10, 14, 16, 20].includes(mark.width), `${mark.name}: drawn at ${mark.width}px`)
    assert.ok(
      Math.abs(mark.line - 1.2) < 0.01,
      `${mark.name}: its line is ${mark.line.toFixed(2)}px on screen, not 1.2px`,
    )
  }

  await mkdir(outDir, { recursive: true })
  await page.locator('aside').screenshot({ path: resolve(outDir, 'sheet.png') })
  console.log(`icon library: ${marks.length} marks drawn, each with a 1.2px line`)
  console.log(`icon library: picture in ${outDir}`)
  await context.close()
} finally {
  await browser.close()
  await stopProcess(admin)
}
