import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const desktop = fileURLToPath(new URL('../', import.meta.url))
if (process.platform === 'darwin') {
  // The release producer assembles and signs Chromium's nested helpers before
  // creating the DMG and updater archive from the same Nessie.app.
  const target = { arm64: 'aarch64-apple-darwin', x64: 'x86_64-apple-darwin' }[process.arch]
  if (!target) throw new Error('Build the Mac desktop on Apple Silicon or Intel.')
  execFileSync(process.execPath, ['scripts/build-signed-macos.mjs', target], { cwd: desktop, stdio: 'inherit' })
} else {
  const pnpm = process.env.npm_execpath
  if (!pnpm) throw new Error('Run pnpm tauri:build:direct in the desktop package.')
  for (const args of [['run', 'prepare:executor-runtime'],
    ['exec', 'tauri', 'build', '--features', 'direct-updater', '--config', 'src-tauri/tauri.direct-updater.conf.json']]) {
    execFileSync(process.execPath, [pnpm, ...args], { cwd: desktop, stdio: 'inherit' })
  }
}
