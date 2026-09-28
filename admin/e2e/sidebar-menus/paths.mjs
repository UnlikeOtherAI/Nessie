// Where a labelled capture lives. A label names one state of the code — a
// branch before a change, the same branch after it — so two can sit side by
// side and be compared.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'

import { REPO_ROOT } from '../navigation/lib/config.mjs'

export const OUTPUT_ROOT = resolve(REPO_ROOT, 'e2e/screenshots/sidebar-menus')

export const labelDirectory = (label) => {
  assert.match(label, /^[a-z0-9-]+$/u, `a label is lower-case letters, digits and dashes: "${label}"`)
  return resolve(OUTPUT_ROOT, label)
}
