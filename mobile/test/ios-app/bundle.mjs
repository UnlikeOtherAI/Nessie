// Packs only the app's JavaScript, the way `build-simulator.mjs` does, with its source map. Put `main.jsbundle` into
// a simulator app that is already built to try a JavaScript change without building the app again, then sign the app
// again: codesign --force --sign - --preserve-metadata=entitlements Nessie.app
//
//   node mobile/test/ios-app/bundle.mjs   writes .artifacts/ios-js/main.jsbundle and main.jsbundle.map
import { spawnSync } from 'node:child_process'
import { mkdirSync, renameSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const mobile = join(root, 'mobile')
const out = join(root, '.artifacts/ios-js')
const origin = 'http://127.0.0.1:6517'
const env = {
  ...process.env, CI: '1', NODE_ENV: 'production', EXPO_PUBLIC_ADMIN_URL: origin, EXPO_PUBLIC_CHAT_API_ORIGIN: origin,
}
const run = (command, args) => {
  const { error, status } = spawnSync(command, args, { cwd: mobile, env, stdio: 'inherit' })
  if (error) throw error
  if (status !== 0) process.exit(status || 1)
}
const react = createRequire(createRequire(join(mobile, 'package.json')).resolve('react-native/package.json'))
const folder = { darwin: 'osx-bin', linux: 'linux64-bin', win32: 'win64-bin' }[process.platform]
const hermes = join(dirname(react.resolve('hermes-compiler/package.json')), 'hermesc', folder, 'hermesc')
const bundle = join(out, 'main.jsbundle')
const text = join(out, 'main.js')

mkdirSync(out, { recursive: true })
run('pnpm', ['exec', 'expo', 'export:embed', '--entry-file', 'index.ts', '--platform', 'ios', '--dev', 'false',
  '--minify', 'false', '--reset-cache', '--bundle-output', text, '--sourcemap-output', bundle + '.map',
  '--assets-dest', join(out, 'assets')])
run(hermes, ['-emit-binary', '-O', '-max-diagnostic-width=80', '-w', '-out', bundle, text])
renameSync(text, join(out, 'source.js'))
