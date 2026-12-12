#!/usr/bin/env node
// Writes a small copy of every newsletter stock picture (docs/standards/newsletter.md
// → "Stock pictures"): `admin/public/newsletter-stock/<industry>/thumb/<place>.jpg`,
// 320 pixels wide. The design store draws fifty designs at once with these; an
// email and a full preview show the picture itself. Run after adding or
// replacing a stock picture, with dependencies installed:
//   node scripts/generate-newsletter-stock-thumbnails.mjs
import { mkdir, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = new URL('..', import.meta.url)
const sharp = createRequire(new URL('packages/runtime/package.json', root))('sharp')
const stock = new URL('admin/public/newsletter-stock/', root)
const WIDTH = 320

let written = 0
for (const industry of await readdir(stock, { withFileTypes: true })) {
  if (!industry.isDirectory()) continue
  const folder = new URL(`${industry.name}/`, stock)
  const thumbs = new URL('thumb/', folder)
  await mkdir(thumbs, { recursive: true })
  for (const file of await readdir(folder)) {
    if (!file.endsWith('.jpg')) continue
    await sharp(fileURLToPath(new URL(file, folder))).resize({ width: WIDTH }).jpeg({ mozjpeg: true, quality: 68 })
      .toFile(fileURLToPath(new URL(file, thumbs)))
    written += 1
  }
}
console.log(`generate-newsletter-stock-thumbnails: ${written} thumbnails`)
