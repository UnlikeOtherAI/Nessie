#!/usr/bin/env node

// What the API serves as a file rather than compiles: the signup forms' embed
// script (api/src/routes/newsletter-embed.ts reads it beside the compiled
// routes, at ../newsletter-embed/embed.js). The source is plain ES5 written to
// be read; dist holds it minified, which is what every site downloads and what
// its size budget is held to (docs/standards/newsletter-signup-forms.md).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { transformSync } from 'esbuild'

const SOURCE = new URL('../src/newsletter-embed/embed.js', import.meta.url)

/** The script as it is served. ES5 in, ES5 out: nothing is lowered, only shortened. */
export const minifyNewsletterEmbed = (source) =>
  transformSync(source, { charset: 'utf8', legalComments: 'none', minify: true, target: 'es5' }).code

export function copyApiStatic(dist = fileURLToPath(new URL('../dist/', import.meta.url))) {
  const built = resolve(dist, 'newsletter-embed/embed.js')
  mkdirSync(dirname(built), { recursive: true })
  writeFileSync(built, minifyNewsletterEmbed(readFileSync(SOURCE, 'utf8')))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) copyApiStatic()
