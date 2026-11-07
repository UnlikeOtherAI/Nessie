import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const projectAvatarSource = readFileSync(
  fileURLToPath(new URL('../src/components/shared/ProjectAvatar.tsx', import.meta.url)),
  'utf8',
)

test('project emojis use no avatar background and unset pictures fall back to the folder glyph', () => {
  assert.doesNotMatch(projectAvatarSource, /bg-\[color:var\(--accent\)\]/)
  // An emoji is the fallback, never drawn over a picture the project has set.
  assert.match(projectAvatarSource, /avatarEmoji\s*$/m)
  assert.match(projectAvatarSource, /kind: 'glyph', glyph: avatarEmoji/)
  assert.match(projectAvatarSource, /d=\{PROJECT_FOLDER_PATH\}/)
  const sharedIconSource = readFileSync(new URL('../src/lib/project-icon-geometry.ts', import.meta.url), 'utf8')
  assert.match(sharedIconSource, /PROJECT_FOLDER_PATH = 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8/)
  // The tile itself is the shared one, so a project matches a person beside it.
  assert.match(projectAvatarSource, /<IdentityTile/)
})
