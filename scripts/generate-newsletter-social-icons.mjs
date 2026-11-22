#!/usr/bin/env node
// Draws the icons a newsletter's Social block shows (docs/standards/newsletter.md
// → "Stock pictures"). A mail app shows no SVG, so each is a PNG in the admin's
// public folder, named as `newsletterSocialIconPath` names it: two tones, each
// plain and knocked out of a disc. Run after `pnpm install`:
//   node scripts/generate-newsletter-social-icons.mjs
// A sent email names these files for good: add a network, never rename one.
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = new URL('..', import.meta.url)
const fromAdmin = createRequire(new URL('admin/package.json', root))
const fromRuntime = createRequire(new URL('packages/runtime/package.json', root))
const brands = fromAdmin('@fortawesome/free-brands-svg-icons')
const solid = fromAdmin('@fortawesome/free-solid-svg-icons')
const sharp = fromRuntime('sharp')

// The networks of NEWSLETTER_SOCIAL_NETWORKS (packages/schemas/src/newsletter-email-vocabulary.ts).
const ICONS = {
  bluesky: brands.faBluesky,
  discord: brands.faDiscord,
  email: solid.faEnvelope,
  facebook: brands.faFacebookF,
  github: brands.faGithub,
  instagram: brands.faInstagram,
  linkedin: brands.faLinkedinIn,
  mastodon: brands.faMastodon,
  pinterest: brands.faPinterestP,
  spotify: brands.faSpotify,
  telegram: brands.faTelegram,
  threads: brands.faThreads,
  tiktok: brands.faTiktok,
  website: solid.faGlobe,
  whatsapp: brands.faWhatsapp,
  x: brands.faXTwitter,
  youtube: brands.faYoutube,
}
const TONES = { dark: '#111827', light: '#ffffff' }
/** Drawn at three times the largest size an email shows one, for sharp screens. */
const SIZE = 120

const glyph = (definition, share, fill) => {
  const [width, height, , , path] = definition.icon
  const scale = (SIZE * share) / Math.max(width, height)
  const x = (SIZE - width * scale) / 2
  const y = (SIZE - height * scale) / 2
  const paths = (Array.isArray(path) ? path : [path]).map((d) => `<path d="${d}" fill="${fill}"/>`).join('')
  return `<g transform="translate(${x.toFixed(3)} ${y.toFixed(3)}) scale(${scale.toFixed(5)})">${paths}</g>`
}

const svg = (definition, tone, circle) => {
  const open = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">`
  if (!circle) return `${open}${glyph(definition, 0.84, tone)}</svg>`
  // The mark is cut out of the disc, so it shows whatever the icon sits on.
  return `${open}<mask id="m"><rect width="${SIZE}" height="${SIZE}" fill="#fff"/>${glyph(definition, 0.5, '#000')}</mask>`
    + `<circle cx="${SIZE / 2}" cy="${SIZE / 2}" r="${SIZE / 2}" fill="${tone}" mask="url(#m)"/></svg>`
}

let written = 0
for (const [toneName, tone] of Object.entries(TONES)) {
  for (const circle of [false, true]) {
    const folder = new URL(`admin/public/newsletter-social/${toneName}${circle ? '-circle' : ''}/`, root)
    await mkdir(folder, { recursive: true })
    for (const [network, definition] of Object.entries(ICONS)) {
      if (!definition) throw new Error(`Font Awesome has no icon for ${network}.`)
      const png = await sharp(Buffer.from(svg(definition, tone, circle))).png({ compressionLevel: 9, palette: true }).toBuffer()
      await writeFile(new URL(`${network}.png`, folder), png)
      written += 1
    }
  }
}
console.log(`generate-newsletter-social-icons: ${written} icons in ${fileURLToPath(new URL('admin/public/newsletter-social/', root))}`)
