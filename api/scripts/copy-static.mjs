#!/usr/bin/env node

// What the API serves as a file rather than compiles: the signup forms' embed
// script (api/src/routes/newsletter-embed.ts reads it beside the compiled
// routes, at ../newsletter-embed/embed.js). The source is plain ES5 written to
// be read; dist holds it minified, which is what every site downloads and what
// its size budget is held to (docs/standards/newsletter.md → "Signup forms").

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { transformSync } from 'esbuild'

const SOURCE = new URL('../src/newsletter-embed/embed.js', import.meta.url)
const BUILT = new URL('../dist/newsletter-embed/embed.js', import.meta.url)

/** The script as it is served. ES5 in, ES5 out: nothing is lowered, only shortened. */
export const minifyNewsletterEmbed = (source) =>
  transformSync(source, { charset: 'utf8', legalComments: 'none', minify: true, target: 'es5' }).code

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  mkdirSync(new URL('.', BUILT), { recursive: true })
  writeFileSync(BUILT, minifyNewsletterEmbed(readFileSync(SOURCE, 'utf8')))
}
