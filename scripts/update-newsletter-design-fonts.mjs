#!/usr/bin/env node
// Copies the fonts Nessie's newsletter designs name into the admin's own
// public folder (docs/standards/newsletter.md → "Fonts"). The admin's content
// policy loads no font from another origin, so a design is previewed in its
// own type only through these copies; a sent email links Google Fonts as
// before. Run when a design names a new family:
//   node scripts/update-newsletter-design-fonts.mjs
// It reads the families from the designs, fetches each from Google Fonts
// (regular and bold, Latin and Latin Extended), writes
// admin/public/newsletter-fonts/<family>.css with its files beside it, removes
// families no design names any more, and rewrites the list everything reads.
// Websites use the same files (docs/standards/design-studio.md → "Type and
// pictures"): a family listed there has to stay in a design, or be added here.
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'

const root = new URL('..', import.meta.url)
const catalogue = new URL('packages/newsletter-designs/src/catalogue/', root)
const fonts = new URL('admin/public/newsletter-fonts/', root)
const list = new URL('packages/schemas/src/newsletter-hosted-fonts.ts', root)
// Google answers with woff2 and one block a script only to a browser it knows.
const AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
const SCRIPTS = new Set(['latin', 'latin-ext'])
const slugOf = (family) => family.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')

const families = new Set()
for (const file of await readdir(catalogue)) {
  if (!file.endsWith('.ts')) continue
  const source = await readFile(new URL(file, catalogue), 'utf8')
  for (const match of source.matchAll(/\b(?:heading|body):\s*'([^']+)'/g)) families.add(match[1])
}

const stylesheet = async (family) => {
  const name = encodeURIComponent(family).replaceAll('%20', '+')
  for (const weights of [':wght@400;700', '']) {
    const response = await fetch(`https://fonts.googleapis.com/css2?family=${name}${weights}&display=swap`, {
      headers: { 'user-agent': AGENT },
    })
    if (response.ok) return response.text()
  }
  throw new Error(`Google Fonts has no family "${family}".`)
}

await mkdir(fonts, { recursive: true })
let bytes = 0
for (const family of [...families].sort()) {
  const slug = slugOf(family)
  const folder = new URL(`${slug}/`, fonts)
  await rm(folder, { force: true, recursive: true })
  await mkdir(folder, { recursive: true })
  const css = await stylesheet(family)
  const kept = []
  const saved = new Map()
  for (const [, script, body] of css.matchAll(/\/\*\s*([a-z0-9-]+)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g)) {
    if (!SCRIPTS.has(script)) continue
    const address = /url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/.exec(body)?.[1]
    if (!address) continue
    if (!saved.has(address)) {
      const file = `${script}-${saved.size + 1}.woff2`
      const data = Buffer.from(await (await fetch(address)).arrayBuffer())
      await writeFile(new URL(file, folder), data)
      bytes += data.length
      saved.set(address, file)
    }
    kept.push(`@font-face {${body.replace(address, `${slug}/${saved.get(address)}`)}}`)
  }
  if (kept.length === 0) throw new Error(`"${family}" has no Latin face.`)
  await writeFile(new URL(`${slug}.css`, fonts), `/* ${family}, from Google Fonts under the family's own open licence. */\n${kept.join('\n')}\n`)
}

// A family no design names any more goes with its files.
const wanted = new Set([...families].map(slugOf))
for (const entry of await readdir(fonts, { withFileTypes: true })) {
  const slug = entry.name.replace(/\.css$/, '')
  if (!wanted.has(slug)) await rm(new URL(entry.name, fonts), { force: true, recursive: true })
}

await writeFile(list, [
  '// Written by scripts/update-newsletter-design-fonts.mjs. Do not edit by hand.',
  'export const NEWSLETTER_HOSTED_FONT_FAMILIES: readonly string[] = [',
  ...[...families].sort().map((family) => `  ${JSON.stringify(family).replaceAll('"', "'")},`),
  ']',
  '',
  "/** The name a family's stylesheet has in the admin's public folder. */",
  'export const hostedFontSlug = (family: string): string =>',
  "  family.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')",
  '',
].join('\n'))
console.log(`update-newsletter-design-fonts: ${families.size} families, ${(bytes / 1024 / 1024).toFixed(1)} MB`)
