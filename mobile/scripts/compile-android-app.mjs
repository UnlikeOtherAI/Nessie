// Compiles the whole Android app, native modules included, without signing or bundling it.
// The `mobile-android` check leaves out every Expo module class; this one does not.
import { spawnSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const mobileRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const services = path.join(mobileRoot, 'google-services.json')

// The Firebase file is private and stays out of Git. A placeholder is enough to compile.
if (!existsSync(services)) {
  writeFileSync(services, JSON.stringify({
    project_info: { project_number: '0', project_id: 'compile-only', storage_bucket: 'compile-only.invalid' },
    client: [{
      client_info: {
        mobilesdk_app_id: '1:0:android:0',
        android_client_info: { package_name: 'com.unlikeotherai.nessie' },
      },
      api_key: [{ current_key: 'compile-only' }],
    }],
    configuration_version: '1',
  }))
}

const run = (command, args, cwd) => {
  const windows = process.platform === 'win32'
  const result = spawnSync(windows ? 'cmd.exe' : command,
    windows ? ['/d', '/s', '/c', [command, ...args].join(' ')] : args,
    { cwd, env: { ...process.env, CI: '1' }, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status || 1)
}

run('pnpm', ['exec', 'expo', 'prebuild', '--clean', '--platform', 'android', '--no-install'], mobileRoot)
run(process.platform === 'win32' ? 'gradlew.bat' : './gradlew',
  [':app:compileDebugKotlin', '--no-daemon', '--console=plain'], path.join(mobileRoot, 'android'))
