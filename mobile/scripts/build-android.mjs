import { spawnSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

// NESSIE_APP_VARIANT selects the app (mobile/variants); unset builds Nessie.
const { resolveAppVariant } = createRequire(import.meta.url)('../variants')
const variant = resolveAppVariant()

const target = process.argv[2]
if (!['apk', 'aab'].includes(target)) {
  throw new Error('Choose apk for direct install or aab for Google Play')
}

const required = [
  'NESSIE_ANDROID_KEYSTORE_PATH',
  'NESSIE_ANDROID_KEYSTORE_PASSWORD',
  'NESSIE_ANDROID_KEY_ALIAS',
  'NESSIE_ANDROID_KEY_PASSWORD',
]
const missing = required.filter((name) => !process.env[name])
if (missing.length) {
  throw new Error(`Missing Android release signing environment: ${missing.join(', ')}`)
}

const mobileRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const androidPackage = variant?.androidPackage ?? 'com.unlikeotherai.nessie'
const googleServicesPath = path.resolve(mobileRoot, variant?.androidGoogleServicesFile ?? 'google-services.json')
let googleServices
try {
  googleServices = JSON.parse(readFileSync(googleServicesPath, 'utf8'))
} catch {
  throw new Error(`Missing or invalid ${googleServicesPath} for Android FCM`)
}
if (googleServices.project_info?.project_id !== 'nessie-509313'
  || !googleServices.client?.some((client) =>
    client.client_info?.android_client_info?.package_name === androidPackage)) {
  throw new Error(`google-services.json must match Nessie Firebase project nessie-509313 and Android package ${androidPackage}`)
}
const run = (command, args, cwd) => {
  // Windows batch launchers require cmd.exe; these arguments are fixed above.
  const windows = process.platform === 'win32'
  const executable = windows ? 'cmd.exe' : command
  const commandArgs = windows ? ['/d', '/s', '/c', [command, ...args].join(' ')] : args
  const result = spawnSync(executable, commandArgs, {
    cwd,
    env: { ...process.env, NODE_ENV: 'production' },
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status || 1)
}

// Metro resolves workspace package exports from their compiled output.
run('pnpm', ['run', 'build:packages'], mobileRoot)
run('pnpm', ['exec', 'expo', 'prebuild', '--clean', '--platform', 'android', '--no-install'], mobileRoot)
// A machine that builds other things too: the settings `test/android-pages/build-emulator.mjs` explains.
const shared = process.env.NESSIE_ANDROID_SHARED_MACHINE === '1'
if (shared) {
  appendFileSync(path.join(mobileRoot, 'android/app/build.gradle'),
    "\nreact { extraPackagerArgs = ['--max-workers', '2'] }\nandroid.lint { checkReleaseBuilds false }\n")
  appendFileSync(path.join(mobileRoot, 'android/gradle.properties'),
    '\norg.gradle.jvmargs=-Xmx5g -XX:MaxMetaspaceSize=1g\nkotlin.compiler.execution.strategy=in-process\n')
}
run(
  process.platform === 'win32' ? 'gradlew.bat' : './gradlew',
  [target === 'apk' ? 'assembleRelease' : 'bundleRelease', '--no-daemon', ...(shared ? ['--max-workers=2'] : [])],
  path.join(mobileRoot, 'android'),
)
