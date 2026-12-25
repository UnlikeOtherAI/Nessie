/**
 * Bundles one app with Metro and compiles the result with Hermes, as its native build does at the very end:
 *
 *   pnpm --filter @nessie/mobile build:packages && pnpm --filter @nessie/mobile check:app-bundle ios
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const platform = process.argv[2]
if (platform !== 'ios' && platform !== 'android') throw new Error('Name a platform: ios or android.')

const mobile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const expo = createRequire(path.join(mobile, 'package.json')).resolve('expo/bin/cli')
const folder = mkdtempSync(path.join(tmpdir(), 'nessie-bundle-'))
const output = path.join(folder, platform === 'ios' ? 'main.jsbundle' : 'index.android.bundle')
try {
  const { status } = spawnSync(process.execPath, [
    expo, 'export:embed', '--platform', platform, '--dev', 'false', '--minify', 'false', '--bytecode',
    '--entry-file', path.join(mobile, 'index.ts'),
    '--bundle-output', output, '--assets-dest', path.join(folder, 'assets'),
  ], { cwd: mobile, env: { ...process.env, NODE_ENV: 'production' }, stdio: 'inherit' })
  if (status !== 0) process.exitCode = status ?? 1
  else console.log(`The ${platform} app bundles: ${(statSync(output).size / 1024 / 1024).toFixed(1)} MB of bytecode.`)
} finally {
  rmSync(folder, { force: true, recursive: true })
}
