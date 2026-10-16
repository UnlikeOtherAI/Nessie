#!/usr/bin/env node

// What the API serves as it is written, which tsc does not carry into dist:
// the signup forms' embed script (api/src/routes/newsletter-embed.ts reads it
// beside the compiled routes, at ../newsletter-embed/embed.js).

import { cpSync } from 'node:fs'

cpSync(new URL('../src/newsletter-embed/', import.meta.url), new URL('../dist/newsletter-embed/', import.meta.url), {
  recursive: true,
})
