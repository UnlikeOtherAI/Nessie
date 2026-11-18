// Run from the repository root: node assets/family/export-stacked.cjs
// Reuses approved pixels; requires the workspace's existing sharp dependency.
const fs = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const sharp = require('sharp')

const ROOT = path.resolve(__dirname, '../..')
const PAPER = '#fff7ec'
const OUT = path.join(process.env.LOCALAPPDATA, 'Temp/family-logo')

async function cropAlpha(input) {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let left = info.width, top = info.height, right = 0, bottom = 0
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    // Ignore isolated near-invisible model residue when finding the crop only.
    // All original pixels inside the padded crop retain their exact RGBA.
    if (data[(y * info.width + x) * 4 + 3] <= 8) continue
    left = Math.min(left, x); top = Math.min(top, y)
    right = Math.max(right, x); bottom = Math.max(bottom, y)
  }
  left = Math.max(0, left - 4); top = Math.max(0, top - 4)
  right = Math.min(info.width - 1, right + 4); bottom = Math.min(info.height - 1, bottom + 4)
  return sharp(input).extract({ left, top, width: right - left + 1, height: bottom - top + 1 })
    .png({ compressionLevel: 9 }).toBuffer()
}

async function square(size, image, background = '#00000000') {
  const meta = await sharp(image).metadata()
  return sharp({ create: { width: size, height: size, channels: 4, background } })
    .composite([{ input: image, left: Math.floor((size - meta.width) / 2),
      top: Math.floor((size - meta.height) / 2) }]).png({ compressionLevel: 9 }).toBuffer()
}

async function save(relative, data) {
  const bytes = relative.startsWith('assets/family/') && relative.endsWith('.webp')
    ? await sharp(data).webp({ lossless: true, exact: true, effort: 6 }).toBuffer() : data
  await fs.writeFile(path.join(ROOT, relative), bytes)
}

async function main() {
  await fs.mkdir(OUT, { recursive: true })
  const mark = await cropAlpha(path.join(ROOT, 'assets/family/logo/mark.webp'))
  const lockup = path.join(ROOT, 'assets/family/logo/lockup-light.webp')
  // x=620 is the empty gap after Nessie, before the F; preserve Family's alpha.
  const wordCrop = await cropAlpha(await sharp(lockup)
    .extract({ left: 620, top: 0, width: 404, height: 341 }).png().toBuffer())
  const { data, info } = await sharp(wordCrop).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  for (let i = 0; i < data.length; i += 4) data[i] = data[i + 1] = data[i + 2] = 0
  const word = await sharp(data, { raw: info }).png().toBuffer()
  const n = await sharp(mark).resize({ width: 560 }).png().toBuffer()
  const family = await sharp(word).resize({ width: 530 }).png().toBuffer()
  const nm = await sharp(n).metadata(), fm = await sharp(family).metadata()
  const height = nm.height + 44 + fm.height
  const pair = await sharp({ create: { width: 560, height, channels: 4, background: '#00000000' } })
    .composite([{ input: n, top: 0, left: 0 }, { input: family, left: 15, top: nm.height + 44 }])
    .png().toBuffer()
  const stacked = await square(1024, pair)
  const icon = await square(1024, pair, PAPER)
  const adaptivePair = await sharp(pair).resize({ height: 620 }).png().toBuffer()
  const adaptive = await square(1024, adaptivePair)
  const maskable = await square(1024, adaptivePair, PAPER)
  await save('assets/family/logo/stacked.webp', stacked)
  await save('mobile/assets/family/icon.png', icon)
  await save('mobile/assets/family/adaptive-icon.png', adaptive)
  await save('mobile/assets/family/splash-mark.png', stacked)
  for (const folder of ['assets/family/logo', 'web/public/media/family/logo', 'admin/public/family/logo']) {
    for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512],
      ['icon-maskable-512.png', 512], ['apple-touch-icon-180.png', 180]]) {
      const source = name === 'icon-maskable-512.png' ? maskable : icon
      const output = folder.startsWith('assets/') ? name.replace('.png', '.webp') : name
      await save(`${folder}/${output}`, await sharp(source).resize(size).png({ compressionLevel: 9 }).toBuffer())
    }
  }
  // Actual-size samples next to the prior plain N, on both wallpapers.
  const plain = await square(1024, await sharp(mark).resize({ height: 760 }).png().toBuffer(), PAPER)
  const sheets = []
  for (const [name, bg] of [['light', '#e7e4df'], ['dark', '#172237']]) {
    const layers = []
    let y = 40
    for (const size of [1024, 180, 120, 60]) {
      for (const [x, img] of [[40, plain], [1104, icon]]) {
        layers.push({ input: await sharp(img).resize(size).png().toBuffer(), left: x, top: y })
      }
      y += size + 40
    }
    const file = path.join(OUT, `icons-${name}.png`)
    await sharp({ create: { width: 2168, height: y, channels: 4, background: bg } })
      .composite(layers).png().toFile(file)
    sheets.push(file)
  }
  const masks = []
  for (const [i, shape] of ['<circle cx="256" cy="256" r="256" fill="white"/>',
    '<rect width="512" height="512" rx="112" fill="white"/>'].entries()) {
    const mask = Buffer.from(`<svg width="512" height="512">${shape}</svg>`)
    const tile = await sharp(adaptive).resize(512).flatten({ background: PAPER }).png().toBuffer()
    const masked = await sharp(tile).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer()
    masks.push({ input: masked, left: 32 + i * 544, top: 32 })
  }
  await sharp({ create: { width: 1120, height: 576, channels: 4, background: '#172237' } })
    .composite(masks).png().toFile(path.join(OUT, 'android-masks.png'))
  const splash = await sharp(stacked).resize(180).png().toBuffer()
  const phone = await sharp({ create: { width: 390, height: 844, channels: 4, background: PAPER } })
    .composite([{ input: splash, left: 105, top: 332 }]).png().toBuffer()
  await sharp({ create: { width: 454, height: 908, channels: 4, background: '#172237' } })
    .composite([{ input: phone, left: 32, top: 32 }]).png().toFile(path.join(OUT, 'splash-phone.png'))
  // Refresh existing inventory entries and add the stacked and mobile exports.
  const csv = path.join(ROOT, 'assets/family/files.csv')
  const paths = (await fs.readFile(csv, 'utf8')).trim().split(/\r?\n/).slice(1).map(line => line.split(',')[0])
  paths.push('assets/family/logo/stacked.webp', 'mobile/assets/family/icon.png',
    'mobile/assets/family/adaptive-icon.png', 'mobile/assets/family/splash-mark.png')
  const rows = ['path,bytes,width,height,alpha_min,alpha_max,transparent_pixels,sha256']
  for (const relative of [...new Set(paths)].sort()) {
    const bytes = await fs.readFile(path.join(ROOT, relative))
    const hash = crypto.createHash('sha256').update(bytes).digest('hex')
    if (relative.endsWith('.ico')) {
      rows.push(`${relative},${bytes.length},48,48,,,,${hash}`); continue
    }
    const { data: pixels, info: im } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    let min = 255, max = 0, transparent = 0
    for (let i = 3; i < pixels.length; i += 4) {
      min = Math.min(min, pixels[i]); max = Math.max(max, pixels[i]); transparent += pixels[i] === 0 ? 1 : 0
    }
    rows.push(`${relative},${bytes.length},${im.width},${im.height},${min},${max},${transparent},${hash}`)
  }
  await fs.writeFile(csv, rows.join('\n') + '\n')
  console.log({ pairWidth: 560, pairHeight: height, wordHeight: fm.height, contactSheets: OUT })
}

main().catch(error => { console.error(error); process.exitCode = 1 })
