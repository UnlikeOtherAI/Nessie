// Copies the family's pictures the apps draw (helper portraits, the portraits a person can take
// as their picture, the mark) from the web section's own files into the iOS module, so the apps
// show exactly the art the web pages show. Android packages the same copies
// (mobile/modules/nessie-chat/android/build.gradle). Run it after changing a picture under
// admin/public/family. `--check` fails when a copy is missing or differs from the web's file.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const from = join(root, 'admin/public/family')
const to = join(root, 'mobile/modules/nessie-chat/ios/FamilyArt')

// The 512 px drawing of each: one size serves every screen.
const wanted = new Map([['mark.webp', 'logo/mark.webp']])
for (const [folder, prefix] of [['helpers', 'helper-'], ['avatars', '']]) {
  for (const file of readdirSync(join(from, folder))) {
    const name = /^(.+)-512\.webp$/.exec(file)?.[1]
    if (name) wanted.set(prefix + name + '.webp', folder + '/' + file)
  }
}

const check = process.argv.includes('--check')
const present = existsSync(to) ? readdirSync(to) : []
const stale = present.filter(file => !wanted.has(file))
const behind = [...wanted].filter(([copy, source]) =>
  !present.includes(copy) || !readFileSync(join(to, copy)).equals(readFileSync(join(from, source))))
if (check) {
  if (stale.length || behind.length) throw new Error('Copy the family art again: node interface/family-art.mjs')
} else {
  mkdirSync(to, { recursive: true })
  for (const file of stale) rmSync(join(to, file))
  for (const [copy, source] of behind) writeFileSync(join(to, copy), readFileSync(join(from, source)))
}
